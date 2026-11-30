#pragma once
#include <stdbool.h>
void ui_wait(const char *status);
void ui_page(bool grid, const char *title, const char *sub, char **rows, int count, bool lan);
int ui_row(int x, int y);
