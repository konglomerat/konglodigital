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
static Box hit[UI_SLOTS], pictures[UI_SLOTS];
static char wanted[UI_SLOTS][17];
#define SIDE 128
#define CACHE_SIZE 16
typedef struct {
  char key[17];
  uint32_t colors[16];
  uint8_t pixels[SIDE * SIDE];
} Art;
static Art *const cache = (Art *)0x70200000U;
static unsigned next_art, valid_art, run_offset, decoded, receive_slot;
static Art *incoming;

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
static void header(const char *title, const char *sub, const char *connection,
                   bool back, const char *extra) {
  rect((Box){0, 0, W, H}, PAPER);
  rect((Box){0, 0, W, 51}, INK);
  hit[UI_BACK] = (Box){4, 3, 94, 45};
  const uint32_t bg = back ? GREEN : INK;
  card(hit[UI_BACK], bg);
  for (int d = -5; d <= 5; d++)
    rect((Box){13 + (d < 0 ? -d : d), 25 + d, 2, 1}, back ? LIGHT : MUTED);
  text(25, 31, 68, "Zur\374ck", body, back ? WHITE : 0xff90a198, bg);
  int width = *extra ? 263 : 364;
  text(106, 25, width, title, titleface, WHITE, INK);
  /* The transport stays visible on every screen. */
  text(107, 44, 34, connection, small, LIGHT, INK);
  text(143, 44, width - 36, sub, small, 0xffdbe5d3, INK);
  if (*extra) {
    hit[6] = (Box){375, 3, 101, 45};
    card(hit[6], GREEN);
    text(385, 31, 86, extra, body, WHITE, GREEN);
  }
}
void ui_wait(const char *status) {
  memset(hit, 0, sizeof(hit));
  header("Druckterminal", "Konglomerat", "ST", false, "");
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
/* Fit up to three lines, keeping complete words where possible. */
static void lines(Box b, const char *s, Face face, uint32_t fg, uint32_t bg) {
  char part[3][72] = {{0}};
  int count = 0, max = b.h >= 67 ? 3 : b.h >= 43 ? 2 : 1;
  while (*s && count < max) {
    int width = 0, n = 0, space = 0;
    while (s[n] && n < 70 &&
           width + glyph(face, (unsigned char)s[n])->advance <= b.w) {
      width += glyph(face, (unsigned char)s[n])->advance;
      if (s[n] == ' ')
        space = n;
      n++;
    }
    if (!n)
      break;
    if (s[n] && space)
      n = space;
    memcpy(part[count++], s, n);
    s += n;
    while (*s == ' ')
      s++;
  }
  int y = b.y + (b.h - 21 * count) / 2 + 17;
  for (int i = 0; i < count; i++)
    text(b.x, y + 21 * i, b.w, part[i], face, fg, bg);
}
static void image_box(int slot, Box b) {
  pictures[slot] = b;
  card(b, 0xfff7f7f2);
}
static void tile(int i, Box b, const char *s, bool device, bool picture) {
  hit[i] = b;
  if (!*s)
    return;
  bool enabled = *s != '~', primary = *s == '!';
  const uint32_t bg = primary ? GREEN : enabled ? WHITE : PAPER;
  if (enabled) {
    card(b, primary ? GREEN : EDGE);
    card((Box){b.x + 1, b.y + 1, b.w - 2, b.h - 2}, bg);
  }
  if (picture) {
    int size = b.h - 8;
    if (size > 98)
      size = 98;
    image_box(i, (Box){b.x + 4, b.y + (b.h - size) / 2, size, size});
    b.x += size + 3;
    b.w -= size + 3;
  } else if (device) {
    printer_icon(b.x + 8, b.y + (b.h - 32) / 2);
    b.x += 36;
    b.w -= 36;
  }
  Box label = {b.x + 8, b.y, b.w - (enabled ? 24 : 15), b.h};
  const char *caption = s + 1;
  const char *divider = picture && b.h >= 90 ? strstr(caption, " \267 ") : NULL;
  if (divider && divider - caption < 63) {
    char group[64];
    size_t length = (size_t)(divider - caption);
    memcpy(group, caption, length);
    group[length] = 0;
    int rows = measure(body, divider + 3) > label.w ? 2 : 1;
    int top = label.y + (label.h - 19 - rows * 21) / 2;
    text(label.x, top + 14, label.w, group, small, MUTED, bg);
    label.y = top + 19;
    label.h = rows * 21;
    caption = divider + 3;
  }
  lines(label, caption, enabled ? body : small,
        primary   ? WHITE
        : enabled ? INK
                  : MUTED,
        bg);
  if (enabled) {
    int x = b.x + b.w - 14, y = b.y + b.h / 2;
    for (int d = -4; d <= 4; d++)
      rect((Box){x + 4 - (d < 0 ? -d : d), y + d, 2, 1},
           primary ? LIGHT : GREEN);
  }
}
void ui_page(const char *layout, const char *title, const char *sub,
             const char *extra, bool back, unsigned images, char **rows,
             bool lan) {
  memset(hit, 0, sizeof(hit));
  memset(pictures, 0, sizeof(pictures));
  memset(wanted, 0, sizeof(wanted));
  incoming = NULL;
  header(title, sub, lan ? "LAN" : "USB", back, extra);
  bool home = !strcmp(layout, "HOME"), cards = !strcmp(layout, "CARDS"),
       detail = !strcmp(layout, "DETAIL");
  int count = 0;
  for (int i = 0; i < 6; i++)
    if (*rows[i])
      count = i + 1;
  int left = 5, width = 470;
  if (detail) {
    if (count) {
      image_box(UI_FEATURED, (Box){7, 77, 174, 174});
      left = 190;
      width = 285;
    } else
      image_box(UI_FEATURED, (Box){132, 55, 216, 216});
  }
  for (int i = 0; i < count; i++) {
    Box b;
    if (home)
      b = (Box){4 + i % 2 * 237, 54 + i / 2 * 73, 234, 70};
    else if (cards)
      b = (Box){4 + i % 2 * 237, 54 + i / 2 * 109, 234, 106};
    else {
      int h = 215 / count;
      b = (Box){left, 54 + i * h, width, h - 3};
    }
    tile(i, b, rows[i], home && strncmp(rows[i] + 1, "Weitere", 7),
         images & (1U << i));
  }
  show();
}
int ui_row(int x, int y) {
  for (int i = 0; i <= UI_BACK; i++) {
    Box b = hit[i];
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)
      return i;
  }
  return -1;
}
static int hex_digit(char c) {
  if (c >= '0' && c <= '9')
    return c - '0';
  if (c >= 'a' && c <= 'f')
    return c - 'a' + 10;
  return -1;
}
static int hex_byte(const char *p) {
  int high = hex_digit(p[0]), low = hex_digit(p[1]);
  return high < 0 || low < 0 ? -1 : high * 16 + low;
}
static void paint(unsigned slot, const Art *art) {
  Box b = pictures[slot];
  for (int y = 0; y < b.h; y++) {
    uint32_t *line = canvas + (b.y + y) * W + b.x;
    const uint8_t *source = art->pixels + (y * SIDE / b.h) * SIDE;
    for (int x = 0; x < b.w; x++)
      line[x] = art->colors[source[x * SIDE / b.w]];
    memcpy((uint32_t *)LCD_LAYER_0_ADDRESS + (b.y + y) * W + b.x, line,
           b.w * 4);
  }
}
bool ui_art(unsigned slot, const char *key) {
  if (slot >= UI_SLOTS || !pictures[slot].w)
    return true;
  if (!strcmp(key, "-")) {
    Box b = pictures[slot];
    lines(b, "Kein Bild", small, MUTED, 0xfff7f7f2);
    show();
    return true;
  }
  if (strlen(key) != 16 || strspn(key, "0123456789abcdef") != 16)
    return true;
  strcpy(wanted[slot], key);
  for (unsigned i = 0; i < valid_art; i++)
    if (!strcmp(cache[i].key, key)) {
      paint(slot, &cache[i]);
      return true;
    }
  return false;
}
bool ui_palette(unsigned slot, const char *key, const char *hex) {
  incoming = NULL;
  if (slot >= UI_SLOTS || !pictures[slot].w || strlen(key) != 16 ||
      strcmp(wanted[slot], key) || strlen(hex) != 96)
    return false;
  Art *entry = cache + next_art;
  entry->key[0] = 0;
  for (int i = 0; i < 16; i++) {
    int r = hex_byte(hex + 6 * i), g = hex_byte(hex + 6 * i + 2),
        b = hex_byte(hex + 6 * i + 4);
    if (r < 0 || g < 0 || b < 0)
      return false;
    entry->colors[i] =
        0xff000000U | ((unsigned)r << 16) | ((unsigned)g << 8) | (unsigned)b;
  }
  incoming = entry;
  decoded = 0;
  run_offset = 0;
  receive_slot = slot;
  return true;
}
void ui_runs(unsigned offset, const char *hex) {
  if (!incoming || offset != run_offset) {
    incoming = NULL;
    return;
  }
  size_t n = strlen(hex);
  if (!n || n % 2 || n > 384) {
    incoming = NULL;
    return;
  }
  for (size_t i = 0; i < n; i += 2) {
    int v = hex_byte(hex + i);
    unsigned len = v < 0 ? 0 : (unsigned)(v >> 4) + 1;
    if (!len || decoded + len > SIDE * SIDE) {
      incoming = NULL;
      return;
    }
    memset(incoming->pixels + decoded, v & 15, len);
    decoded += len;
  }
  run_offset += n / 2;
  if (decoded == SIDE * SIDE) {
    strcpy(incoming->key, wanted[receive_slot]);
    paint(receive_slot, incoming);
    next_art = (next_art + 1) % CACHE_SIZE;
    if (valid_art < CACHE_SIZE)
      valid_art++;
    incoming = NULL;
  }
}
