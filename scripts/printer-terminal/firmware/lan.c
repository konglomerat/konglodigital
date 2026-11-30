#include "lan.h"
#include "ethernetif.h"
#include "lan8742.h"
#include "pairing.h"
#include "stm32h7xx_hal.h"
extern lan8742_Object_t LAN8742;
extern ETH_HandleTypeDef EthHandle;
volatile struct {
  uint32_t id1, id2, basic_status, control, link, address;
} lan_diagnostics;
#include "lwip/dhcp.h"
#include "lwip/init.h"
#include "lwip/tcp.h"
#include "lwip/timeouts.h"
#include "mbedtls/memory_buffer_alloc.h"
#include "mbedtls/ssl.h"
#include "netif/ethernet.h"
#include <string.h>

static struct netif interface;
static struct tcp_pcb *peer;
static RNG_HandleTypeDef rng;
static mbedtls_ssl_context tls;
static mbedtls_ssl_config config;
static unsigned char arena[64000] __attribute__((aligned(8)));
static unsigned char input[8192], output[256];
static size_t available, queued;
static uint32_t started, next_attempt, last_link, received;
static bool initialized, tcp_ready, secure, failed;
static const char *status = "LAN initialisieren";

void Error_Handler(void) { failed = true; }
const char *lan_status(void) { return status; }
bool lan_connected(void) { return secure; }

uint32_t lan_random(void) {
  uint32_t word = 0;
  HAL_RNG_GenerateRandomNumber(&rng, &word);
  return word;
}
static int entropy(void *unused, unsigned char *dst, size_t n) {
  while (n) {
    uint32_t word;
    if (HAL_RNG_GenerateRandomNumber(&rng, &word) != HAL_OK)
      return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
    size_t count = n < sizeof(word) ? n : sizeof(word);
    memcpy(dst, &word, count);
    dst += count;
    n -= count;
  }
  return 0;
}
static int send_tls(void *unused, const unsigned char *src, size_t n) {
  if (!peer)
    return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
  size_t count = tcp_sndbuf(peer);
  if (count > n)
    count = n;
  if (!count)
    return MBEDTLS_ERR_SSL_WANT_WRITE;
  err_t result = tcp_write(peer, src, (u16_t)count, TCP_WRITE_FLAG_COPY);
  if (result == ERR_MEM)
    return MBEDTLS_ERR_SSL_WANT_WRITE;
  if (result != ERR_OK)
    return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
  tcp_output(peer);
  return (int)count;
}
static int recv_tls(void *unused, unsigned char *dst, size_t n) {
  if (!available)
    return MBEDTLS_ERR_SSL_WANT_READ;
  size_t count = n < available ? n : available;
  memcpy(dst, input, count);
  available -= count;
  memmove(input, input + count, available);
  tcp_recved(peer, (u16_t)count);
  return (int)count;
}
static err_t incoming(void *arg, struct tcp_pcb *pcb, struct pbuf *p,
                      err_t err) {
  if (!p) {
    failed = true;
    return ERR_OK;
  }
  if (p->tot_len > sizeof(input) - available)
    return ERR_MEM;
  available += pbuf_copy_partial(p, input + available, p->tot_len, 0);
  pbuf_free(p);
  return ERR_OK;
}
static void lost(void *arg, err_t err) {
  peer = NULL;
  failed = true;
}
static err_t connected(void *arg, struct tcp_pcb *pcb, err_t err) {
  tcp_ready = err == ERR_OK;
  failed = !tcp_ready;
  tcp_nagle_disable(pcb);
  return ERR_OK;
}
static void disconnect(uint32_t now) {
  bool changed = secure;
  secure = false;
  if (peer) {
    tcp_err(peer, NULL);
    tcp_abort(peer);
    peer = NULL;
  }
  mbedtls_ssl_free(&tls);
  mbedtls_ssl_init(&tls);
  tcp_ready = failed = false;
  available = queued = 0;
  next_attempt = now + 3000;
  if (changed)
    display_transport_changed();
}
static void connect_server(uint32_t now) {
  ip_addr_t address;
  if (!ipaddr_aton(TERMINAL_SERVER_IP, &address))
    return;
  peer = tcp_new();
  if (!peer || mbedtls_ssl_setup(&tls, &config)) {
    disconnect(now);
    return;
  }
  mbedtls_ssl_set_bio(&tls, NULL, send_tls, recv_tls, NULL);
  tcp_recv(peer, incoming);
  tcp_err(peer, lost);
  started = now;
  if (tcp_connect(peer, &address, 7743, connected) != ERR_OK)
    disconnect(now);
}
void lan_init(void) {
  RCC_OscInitTypeDef osc = {.OscillatorType = RCC_OSCILLATORTYPE_HSI48,
                            .HSI48State = RCC_HSI48_ON};
  RCC_PeriphCLKInitTypeDef clk = {.PeriphClockSelection = RCC_PERIPHCLK_RNG,
                                  .RngClockSelection = RCC_RNGCLKSOURCE_HSI48};
  if (HAL_RCC_OscConfig(&osc) || HAL_RCCEx_PeriphCLKConfig(&clk))
    return;
  __HAL_RCC_RNG_CLK_ENABLE();
  rng.Instance = RNG;
  if (HAL_RNG_Init(&rng) != HAL_OK)
    return;
  mbedtls_memory_buffer_alloc_init(arena, sizeof(arena));
  mbedtls_ssl_config_init(&config);
  mbedtls_ssl_init(&tls);
  if (mbedtls_ssl_config_defaults(&config, MBEDTLS_SSL_IS_CLIENT,
                                  MBEDTLS_SSL_TRANSPORT_STREAM,
                                  MBEDTLS_SSL_PRESET_DEFAULT))
    return;
  mbedtls_ssl_conf_rng(&config, entropy, NULL);
  const unsigned char identity[] = "konglo-display";
  if (mbedtls_ssl_conf_psk(&config, pairing_key, sizeof(pairing_key), identity,
                           sizeof(identity) - 1))
    return;
  lwip_init();
  if (!netif_add(&interface, NULL, NULL, NULL, NULL, ethernetif_init,
                 ethernet_input) ||
      failed)
    return;
  netif_set_default(&interface);
  netif_set_up(&interface);
  if (dhcp_start(&interface) != ERR_OK)
    return;
  initialized = true;
  status = "Kein LAN-Kabel";
}
void lan_write(const char *text) {
  size_t n = strlen(text);
  if (n > sizeof(output) - queued) {
    failed = true;
    return;
  }
  memcpy(output + queued, text, n);
  queued += n;
}
static bool again(int rc) {
  return rc == MBEDTLS_ERR_SSL_WANT_READ || rc == MBEDTLS_ERR_SSL_WANT_WRITE;
}
void lan_poll(uint32_t now) {
  if (!initialized)
    return;
  ethernetif_input(&interface);
  sys_check_timeouts();
  if (now - last_link >= 250) {
    ethernet_link_check_state(&interface);
    uint32_t v = 0;
    if (HAL_ETH_ReadPHYRegister(&EthHandle, LAN8742.DevAddr, LAN8742_PHYI1R,
                                &v) == HAL_OK)
      lan_diagnostics.id1 = v;
    if (HAL_ETH_ReadPHYRegister(&EthHandle, LAN8742.DevAddr, LAN8742_PHYI2R,
                                &v) == HAL_OK)
      lan_diagnostics.id2 = v;
    if (HAL_ETH_ReadPHYRegister(&EthHandle, LAN8742.DevAddr, LAN8742_BSR, &v) ==
        HAL_OK)
      lan_diagnostics.basic_status = v;
    if (HAL_ETH_ReadPHYRegister(&EthHandle, LAN8742.DevAddr, LAN8742_BCR, &v) ==
        HAL_OK)
      lan_diagnostics.control = v;
    lan_diagnostics.link = netif_is_link_up(&interface);
    lan_diagnostics.address = netif_ip4_addr(&interface)->addr;
    last_link = now;
  }
  if (failed || (peer && (!netif_is_link_up(&interface) ||
                          (!secure && now - started > 16000) ||
                          (secure && now - received > 150000))))
    disconnect(now);
  if (!netif_is_link_up(&interface)) {
    status = "Kein LAN-Kabel";
    return;
  }
  if (!dhcp_supplied_address(&interface)) {
    status = "LAN: Warte auf IP";
    return;
  }
  status = secure ? "LAN online" : "LAN: Verbinden";
  if (!peer) {
    if ((int32_t)(now - next_attempt) >= 0)
      connect_server(now);
    return;
  }
  if (!tcp_ready)
    return;
  if (!secure) {
    int rc = mbedtls_ssl_handshake(&tls);
    if (again(rc))
      return;
    if (rc) {
      disconnect(now);
      return;
    }
    secure = true;
    received = now;
    display_transport_changed();
  }
  if (queued) {
    int n = mbedtls_ssl_write(&tls, output, queued);
    if (n > 0) {
      queued -= n;
      memmove(output, output + n, queued);
    } else if (!again(n)) {
      disconnect(now);
      return;
    }
  }
  unsigned char plain[640];
  int count = mbedtls_ssl_read(&tls, plain, sizeof(plain));
  if (count > 0) {
    received = now;
    for (int i = 0; i < count; i++)
      display_receive(plain[i]);
  } else if (!again(count))
    disconnect(now);
}
