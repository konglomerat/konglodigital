#include "stm32h735g_discovery.h"
#include "stm32h735g_discovery_lcd.h"
#include "stm32h735g_discovery_ts.h"
#include "stm32_lcd.h"
#include "lan.h"
#include "ui.h"


#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>


#define PAPER 0xFFF6F3ECU
#define INK 0xFF152F28U
#define BUTTON 0xFFDFE7DCU
#define ACCENT 0xFF24533FU
#define LINE_SIZE 640U
#define RING_SIZE 2048U
static uint8_t rx_byte;
static volatile uint8_t ring[RING_SIZE];
static volatile uint16_t rx_head, rx_tail;
static volatile bool rx_error;
static char line[LINE_SIZE];
static size_t line_length;
static bool discard_line;
volatile uint32_t app_stage, fault_registers[3];
static uint32_t screen, last_seen;
static int32_t touch_init_result;
static bool enabled[8], released, held;
static int touch_row = -1;
static uint32_t touch_since;
static void reply(const char *text) {
  if (lan_connected()) {lan_write(text); return;}
  HAL_UART_Transmit(&hcom_uart[COM1], (const uint8_t *)text, strlen(text), 200);
}

static void fail(uint32_t stage) {
  app_stage = stage;
  BSP_LED_Init(LED2);
  for (;;) { BSP_LED_Toggle(LED2); HAL_Delay(200); }
}

static void clock_init(void) {
  RCC_OscInitTypeDef osc = {0};
  RCC_ClkInitTypeDef clk = {0};
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE0);
  while (!__HAL_PWR_GET_FLAG(PWR_FLAG_VOSRDY)) {}
  osc.OscillatorType = RCC_OSCILLATORTYPE_HSE;
  osc.HSEState = RCC_HSE_ON;
  osc.PLL.PLLState = RCC_PLL_ON;
  osc.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  osc.PLL.PLLM = 5; osc.PLL.PLLN = 104;
  osc.PLL.PLLP = 1; osc.PLL.PLLQ = 4; osc.PLL.PLLR = 2;
  osc.PLL.PLLRGE = RCC_PLL1VCIRANGE_2;
  osc.PLL.PLLVCOSEL = RCC_PLL1VCOWIDE;
  if (HAL_RCC_OscConfig(&osc) != HAL_OK) fail(101);
  clk.ClockType = RCC_CLOCKTYPE_SYSCLK | RCC_CLOCKTYPE_HCLK | RCC_CLOCKTYPE_D1PCLK1 |
                  RCC_CLOCKTYPE_PCLK1 | RCC_CLOCKTYPE_PCLK2 | RCC_CLOCKTYPE_D3PCLK1;
  clk.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  clk.SYSCLKDivider = RCC_SYSCLK_DIV1; clk.AHBCLKDivider = RCC_HCLK_DIV2;
  clk.APB3CLKDivider = RCC_APB3_DIV2; clk.APB1CLKDivider = RCC_APB1_DIV2;
  clk.APB2CLKDivider = RCC_APB2_DIV2; clk.APB4CLKDivider = RCC_APB4_DIV2;
  if (HAL_RCC_ClockConfig(&clk, FLASH_LATENCY_3) != HAL_OK) fail(102);
}

/* 25 MHz / 5 = 5 MHz PLL input requires the 4-8 MHz input range. */
HAL_StatusTypeDef MX_LTDC_ClockConfig(LTDC_HandleTypeDef *handle) {
  (void)handle;
  RCC_PeriphCLKInitTypeDef c = {0};
  c.PeriphClockSelection = RCC_PERIPHCLK_LTDC;
  c.PLL3.PLL3M = 5; c.PLL3.PLL3N = 160;
  c.PLL3.PLL3P = 2; c.PLL3.PLL3Q = 2; c.PLL3.PLL3R = 83;
  c.PLL3.PLL3VCOSEL = RCC_PLL3VCOWIDE; c.PLL3.PLL3RGE = RCC_PLL3VCIRANGE_2;
  return HAL_RCCEx_PeriphCLKConfig(&c);
}

HAL_StatusTypeDef MX_OSPI_ClockConfig(OSPI_HandleTypeDef *handle) {
  (void)handle;
  RCC_PeriphCLKInitTypeDef c = {0};
  c.PeriphClockSelection = RCC_PERIPHCLK_OSPI;
  c.OspiClockSelection = RCC_OSPICLKSOURCE_PLL2;
  c.PLL2.PLL2M = 5; c.PLL2.PLL2N = 80;
  c.PLL2.PLL2P = 5; c.PLL2.PLL2Q = 2; c.PLL2.PLL2R = 2;
  c.PLL2.PLL2VCOSEL = RCC_PLL2VCOWIDE; c.PLL2.PLL2RGE = RCC_PLL2VCIRANGE_2;
  return HAL_RCCEx_PeriphCLKConfig(&c);
}

static void memory_init(void) {
  MPU_Region_InitTypeDef m = {0};
  HAL_MPU_Disable();
  m.Enable = MPU_REGION_ENABLE; m.Number = MPU_REGION_NUMBER0;
  m.BaseAddress = 0x70000000U; m.Size = MPU_REGION_SIZE_16MB;
  m.AccessPermission = MPU_REGION_FULL_ACCESS; m.DisableExec = MPU_INSTRUCTION_ACCESS_DISABLE;
  m.TypeExtField = MPU_TEX_LEVEL1;
  m.IsCacheable = MPU_ACCESS_NOT_CACHEABLE; m.IsBufferable = MPU_ACCESS_NOT_BUFFERABLE;
  m.IsShareable = MPU_ACCESS_SHAREABLE;
  HAL_MPU_ConfigRegion(&m);
  HAL_MPU_Enable(MPU_PRIVILEGED_DEFAULT);
  /* No data cache: LCD/DMA2D and CPU see the same external framebuffer. */
  SCB_EnableICache();
}


static void waiting(void) {
  screen=0; released=false;held=false;
  ui_wait(lan_status());
}
void display_transport_changed(void) {
  line_length=0;discard_line=false;rx_tail=rx_head;
  waiting();
  if(!lan_connected())reply("TERMINAL/1 READY 480 272\n");
  else {const uint8_t notice[]="LAN_ACTIVE\n"; HAL_UART_Transmit(&hcom_uart[COM1],notice,sizeof(notice)-1,200);}
}
static void process_line(void) {
  if (!strcmp(line,"PING")) {reply("TERMINAL/1 READY 480 272\n"); return;}
  if (!strcmp(line,"ALIVE")) {last_seen=HAL_GetTick();reply(screen?"ALIVE_OK\n":"TERMINAL/1 READY 480 272\n");return;}
  if (!strcmp(line,"STATUS")) {
    char out[100]; snprintf(out,sizeof(out),"TERMINAL SCREEN %lu TS %ld %s\n",(unsigned long)screen,(long)touch_init_result,lan_status()); reply(out);return;
  }
  /* Every picture fragment belongs to the displayed page. */
  if (!strncmp(line,"ART ",4) || !strncmp(line,"PAL ",4) || !strncmp(line,"RUN ",4)){
    char *command=strtok(line," "),*sequence=strtok(NULL," "),*number=strtok(NULL," "),*value=strtok(NULL," ");
    if(!sequence || !number || !value || strtoul(sequence,NULL,10)!=screen || !screen)return;
    unsigned n=strtoul(number,NULL,10);
    if(!strcmp(command,"ART")){
        if(!ui_art(n,value)){
            char request[64];snprintf(request,sizeof(request),"NEED %lu %u %s\n",(unsigned long)screen,n,value);reply(request);
        }
    }else if(!strcmp(command,"PAL")){
        char *palette=strtok(NULL," ");if(palette)ui_palette(n,value,palette);
    }else ui_runs(n,value);
    return;
  }
  char *fields[14],*next=line;
  for(int i=0;i<14;i++){
    fields[i]=next;char *tab=strchr(next,'\t');
    if(i<13){if(!tab)return;*tab=0;next=tab+1;}
    else if(tab)return;
  }
  if(strcmp(fields[0],"VIEW") || !*fields[1] || strlen(fields[1])>9 ||
     strspn(fields[1],"0123456789")!=strlen(fields[1]))return;
  uint32_t seq=strtoul(fields[1],NULL,10);
  if(!seq)return;
  int limit=!strcmp(fields[2],"CARDS")?4:6;
  for(int i=limit;i<6;i++)if(*fields[i+8])return;
  for(int i=0;i<6;i++)enabled[i]=fields[i+8][0]=='+' || fields[i+8][0]=='!';
  enabled[6]=*fields[6]!=0;enabled[7]=!strcmp(fields[5],"1");
  screen=seq;last_seen=HAL_GetTick();released=false;
  ui_page(fields[2],fields[3],fields[4],fields[6],enabled[7],strtoul(fields[7],NULL,10),fields+8,lan_connected());
  char ack[40];snprintf(ack,sizeof(ack),"PAGE_OK %lu\n",(unsigned long)seq);reply(ack);
}
static void poll_touch(uint32_t now) {
  static uint32_t poll;
  if(now-poll<20 || !screen) return;
  poll=now;TS_State_t ts={0};
  if(BSP_TS_GetState(0,&ts)!=BSP_ERROR_NONE){released=false;return;}
  if (!ts.TouchDetected){released=true;held=false;return;}
  int row=ui_row(ts.TouchX,ts.TouchY);
  if(ts.TouchDetected!=1 || row<0 || !enabled[row]){released=false;return;}
  if(!held){held=true;touch_since=now;touch_row=row;}
  if(touch_row!=row) released=false;
  if(released && now-touch_since>=50){
    char out[48];snprintf(out,sizeof(out),"TOUCH %lu %d\n",(unsigned long)screen,row);
    released=false;reply(out);
  }
}
void USART3_IRQHandler(void) { HAL_UART_IRQHandler(&hcom_uart[COM1]); }
void SysTick_Handler(void) { HAL_IncTick(); }
void HAL_UART_RxCpltCallback(UART_HandleTypeDef *handle) {
  if (handle->Instance != USART3) return;
  uint16_t next = (rx_head + 1U) % RING_SIZE;
  if (next != rx_tail) { ring[rx_head] = rx_byte; rx_head = next; } else rx_error = true;
  HAL_UART_Receive_IT(handle, &rx_byte, 1);
}
void HAL_UART_ErrorCallback(UART_HandleTypeDef *handle) {
  if (handle->Instance != USART3) return;
  rx_error = true;
  HAL_UART_Receive_IT(handle, &rx_byte, 1);
}
void HardFault_Handler(void) {
  fault_registers[0] = SCB->CFSR; fault_registers[1] = SCB->HFSR; fault_registers[2] = SCB->BFAR;
  app_stage = 999; for (;;) {}
}
void _init(void) {}
void _fini(void) {}

void display_receive(uint8_t c) {
      if (c == '\r') return;
      if (c == '\n') {
        if (!discard_line && line_length) { line[line_length] = 0; process_line(); }
        else if (discard_line) reply("ERR overflow\n");
        line_length = 0; discard_line = false;
      } else if (!discard_line) {
        if ((c != '\t' && (c < 32 || (c >= 127 && c < 160))) || line_length >= LINE_SIZE - 1) {
          discard_line = true; line_length = 0;
        } else line[line_length++] = (char)c;
      }
}

int main(void) {
  memory_init(); HAL_Init(); app_stage = 1;
  clock_init(); app_stage = 2;
  BSP_LED_Init(LED1); BSP_LED_Init(LED2);
  COM_InitTypeDef com = {.BaudRate = 115200, .WordLength = COM_WORDLENGTH_8B,
    .StopBits = COM_STOPBITS_1, .Parity = COM_PARITY_NONE, .HwFlowCtl = COM_HWCONTROL_NONE};
  if (BSP_COM_Init(COM1, &com) != BSP_ERROR_NONE) fail(103);
  reply("BOOT KONGLO/1\n"); app_stage = 3;
  if (BSP_LCD_Init(0, LCD_ORIENTATION_LANDSCAPE) != BSP_ERROR_NONE) fail(104);
  UTIL_LCD_SetFuncDriver(&LCD_Driver); UTIL_LCD_SetLayer(0);
  TS_Init_t touch_init = {.Width = 480, .Height = 272, .Orientation = TS_SWAP_XY, .Accuracy = 2};
  touch_init_result = BSP_TS_Init(0, &touch_init);
  lan_init();
  waiting();
  HAL_NVIC_SetPriority(USART3_IRQn, 5, 0); HAL_NVIC_EnableIRQ(USART3_IRQn);
  HAL_UART_Receive_IT(&hcom_uart[COM1], &rx_byte, 1);
  app_stage = 4; reply("TERMINAL/1 READY 480 272\n");
  for (;;) {
    if (rx_error) { rx_error = false; discard_line = true; line_length = 0; }
    while (rx_tail != rx_head) {
      uint8_t c = ring[rx_tail]; rx_tail = (rx_tail + 1U) % RING_SIZE;
      if (!lan_connected()) display_receive(c);

    }
    uint32_t now = HAL_GetTick();
    lan_poll(now);
    now=HAL_GetTick();
    poll_touch(now);
    if(screen && now-last_seen>150000) waiting();
  }
}
