#pragma once
#define NO_SYS 1
#define LWIP_SOCKET 0
#define LWIP_NETCONN 0
#define LWIP_DHCP 1
#define LWIP_DNS 1
#define LWIP_IPV6 0
#define LWIP_STATS 0
#define LWIP_SUPPORT_CUSTOM_PBUF 1
#define MEM_ALIGNMENT 4
#define MEM_SIZE (32 * 1024)
#define TCP_MSS 1460
#define TCP_WND (4 * TCP_MSS)
#define TCP_SND_BUF (4 * TCP_MSS)
/* lwIP and the Ethernet HAL are polled from one context. */
#define SYS_LIGHTWEIGHT_PROT 0
