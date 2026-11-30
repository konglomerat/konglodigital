#pragma once
#include <stdint.h>
uint32_t lan_random(void);
#define LWIP_RAND() lan_random()
#define LWIP_NOASSERT_ON_ERROR 1
