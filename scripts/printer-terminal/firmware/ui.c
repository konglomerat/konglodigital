#include "ui.h"
#include "font_atlas.h"
#include "stm32h735g_discovery_lcd.h"
#include <stdint.h>
#include <string.h>

#define W 480
#define H 272
#define PAPER 0xfff5f1e7u
#define INK 0xff20332cu
#define MUTED 0xff55685fu
#define GREEN 0xff326547u
#define LIGHT 0xffc6e9a2u
#define WHITE 0xfffffef8u
#define EDGE 0xffd9dcd0u
static uint32_t *const canvas = (uint32_t *)0x70100000U;
typedef struct {
  int x, y, w, h;
} Box;
static Box hit[7];
static int hits;

static void rect(Box b, uint32_t color) {
  for (int y = b.y; y < b.y + b.h; y++)
    for (int x = b.x; x < b.x + b.w; x++)
      canvas[y * W + x] = color;
}
static void card(Box b, uint32_t color) {
  rect((Box){b.x + 3, b.y, b.w - 6, b.h}, color);
  rect((Box){b.x, b.y + 3, b.w, b.h - 6}, color);
  rect((Box){b.x + 1, b.y + 1, b.w - 2, b.h - 2}, color);
}
static uint32_t blend(uint32_t fg, uint32_t bg, unsigned a) {
  uint32_t rb = ((fg & 0xff00ff) * a + (bg & 0xff00ff) * (16 - a)) >> 4;
  uint32_t g = ((fg & 0xff00) * a + (bg & 0xff00) * (16 - a)) >> 4;
  return 0xff000000 | (rb & 0xff00ff) | (g & 0xff00);
}
typedef struct {
  const Glyph *glyphs;
  const unsigned char *alpha;
} Face;
static const Face body = {body_glyphs, body_alpha},
                  titleface = {title_glyphs, title_alpha},
                  small = {small_glyphs, small_alpha};
static const Glyph *glyph(Face f, unsigned char c) {
  return &f.glyphs[(c < 32 ? '?' : c) - 32];
}
static int measure(Face f, const char *s) {
  int width = 0;
  for (; *s; s++)
    width += glyph(f, *s)->advance;
  return width;
}
static void text(int x, int baseline, int max, const char *s, Face f,
                 uint32_t fg, uint32_t bg) {
  int end = x + max;
  for (; *s; s++) {
    const Glyph *g = glyph(f, *s);
    if (x + g->advance > end)
      break;
    for (int i = 0; i < g->w * g->h; i++) {
      unsigned bits = f.alpha[g->offset + i / 2];
      unsigned a = i % 2 ? bits & 15 : bits >> 4;
      if (!a)
        continue;
      int px = x + g->x + i % g->w, py = baseline + g->y + i / g->w;
      if (px >= 0 && px < end && px < W && py >= 0 && py < H)
        canvas[py * W + px] = a == 15 ? fg : blend(fg, bg, a);
    }
    x += g->advance;
  }
}
static void show(void) {
  memcpy((void *)LCD_LAYER_0_ADDRESS, canvas, W * H * 4);
}
static void header(const char *title, const char *sub, const char *connection) {
  rect((Box){0, 0, W, H}, PAPER);
  rect((Box){0, 0, W, 62}, INK);
  rect((Box){0, 0, 5, 62}, LIGHT);
  text(15, 29, 392, title, titleface, WHITE, INK);
  text(16, 50, 449, sub, small, 0xffdbe5d3, INK);
  card((Box){410, 9, 57, 24}, GREEN);
  text(422, 26, 43, connection, small, WHITE, GREEN);
}
void ui_wait(const char *status) {
  hits = 0;
  header("Druckterminal", "Konglomerat", "ST");
  text(22, 135, 430, "Verbindung aufbauen", titleface, INK, PAPER);
  text(23, 165, 430, status, body, GREEN, PAPER);
  show();
}
static void printer_icon(int x, int y) {
  card((Box){x, y, 31, 32}, 0xffe3ebdcu);
  rect((Box){x + 6, y + 6, 19, 18}, GREEN);
  rect((Box){x + 8, y + 8, 15, 13}, 0xffe3ebdcu);
  rect((Box){x + 10, y + 10, 11, 2}, GREEN);
  rect((Box){x + 15, y + 12, 3, 4}, GREEN);
  rect((Box){x + 11, y + 18, 9, 2}, GREEN);
  rect((Box){x + 5, y + 25, 21, 2}, GREEN);
}
static void tile(Box b, const char *s, bool grid, bool primary, bool enabled,
                 bool device) {
  uint32_t bg = primary ? GREEN : enabled ? WHITE : PAPER;
  uint32_t fg = primary ? WHITE : enabled ? INK : MUTED;
  if (enabled) {
    card(b, primary ? GREEN : EDGE);
    card((Box){b.x + 1, b.y + 1, b.w - 2, b.h - 2}, bg);
  }
  if (device) {
    printer_icon(b.x + 8, b.y + (b.h - 32) / 2);
    b.x += 35;
    b.w -= 35;
  }
  int room = b.w - (enabled ? 36 : 20);
  if (grid && measure(body, s) > room && b.h >= 46) {
    char first[80];
    size_t len = 0, space = 0;
    for (; s[len] && len < sizeof(first) - 1; len++) {
      first[len] = s[len];
      first[len + 1] = 0;
      if (measure(body, first) > room)
        break;
      if (s[len] == ' ')
        space = len;
    }
    if (space)
      len = space;
    first[len] = 0;
    text(b.x + 12, b.y + 21, room, first, body, fg, bg);
    while (s[len] == ' ')
      len++;
    text(b.x + 12, b.y + 40, room, s + len, small, fg, bg);
  } else
    text(b.x + 12, b.y + b.h / 2 + 6, room, s, enabled ? body : small, fg, bg);
  if (enabled) {
    int x = b.x + b.w - 18, y = b.y + b.h / 2;
    for (int d = -4; d <= 4; d++)
      rect((Box){x + 4 - (d < 0 ? -d : d), y + d, 2, 1},
           primary ? LIGHT : GREEN);
  }
}
void ui_page(bool grid, const char *title, const char *sub, char **rows,
             int count, bool lan) {
  header(title, sub, lan ? "LAN" : "USB");
  hits = count;
  for (int i = 0; i < count; i++) {
    Box b =
        grid ? (i == 6 ? (Box){8, 227, 464, 39}
                       : (Box){8 + (i % 2) * 234, 68 + (i / 2) * 53, 230, 49})
             : (Box){8, 66 + i * 40, 464, 38};
    hit[i] = b;
    if (!*rows[i])
      continue;
    bool enabled = rows[i][0] != '~';
    bool primary = rows[i][0] == '!';
    tile(b, rows[i] + (!enabled || primary), grid, primary, enabled,
         grid && i < 6 && !strcmp(title, "Drucker") &&
             strncmp(rows[i], "Weitere", 7) &&
             strncmp(rows[i], "Erste Seite", 11));
  }
  show();
}
int ui_row(int x, int y) {
  for (int i = 0; i < hits; i++) {
    Box b = hit[i];
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)
      return i;
  }
  return -1;
}
