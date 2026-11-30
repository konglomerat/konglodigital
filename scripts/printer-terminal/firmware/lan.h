#pragma once
#include <stdbool.h>
#include <stdint.h>
void lan_init(void);
void lan_poll(uint32_t now);
bool lan_connected(void);
void lan_write(const char *text);
const char *lan_status(void);
void display_transport_changed(void);
void display_receive(uint8_t byte);
