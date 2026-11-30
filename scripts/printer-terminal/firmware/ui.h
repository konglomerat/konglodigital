#pragma once
#include <stdbool.h>
#include <stdint.h>
enum { UI_BACK = 7, UI_FEATURED = 8, UI_SLOTS = 9 };
void ui_wait(const char *status);
void ui_page(const char *layout, const char *title, const char *sub,
             const char *extra, bool back, unsigned images, char **rows,
             bool lan);
int ui_row(int x, int y);
bool ui_art(unsigned slot, const char *key);
bool ui_palette(unsigned slot, const char *key, const char *hex);
void ui_runs(unsigned offset, const char *hex);
