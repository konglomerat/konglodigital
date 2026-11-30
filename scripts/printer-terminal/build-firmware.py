#!/usr/bin/env python3
"""Build the STM32H735G-DK firmware with the pinned xPack ARM toolchain."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import os
import re
import subprocess
import runpy
import ipaddress

os.umask(0o077)
ROOT = Path(__file__).resolve().parent
CUBE = Path(os.environ.get("KONGLO_SDK", str(ROOT / ".deps/STM32CubeH7"))).resolve()
BIN = Path(
    os.environ.get(
        "ARM_TOOLCHAIN_BIN", ROOT / ".deps/xpack-arm-none-eabi-gcc-15.2.1-1.1/bin"
    )
)
BUILD = Path(os.environ.get("KONGLO_BUILD", ROOT / "build"))
BUILD.mkdir(exist_ok=True)
CONFIG = BUILD / "config"
CONFIG.mkdir(exist_ok=True)


def write_changed(path, content):
    if not path.exists() or path.read_text() != content:
        path.write_text(content)


modules = {
    "CORTEX",
    "DMA",
    "DMA2D",
    "EXTI",
    "ETH",
    "RNG",
    "FLASH",
    "GPIO",
    "I2C",
    "LTDC",
    "MDMA",
    "OSPI",
    "PWR",
    "RCC",
    "TIM",
    "UART",
}
config = (
    CUBE / "Drivers/STM32H7xx_HAL_Driver/Inc/stm32h7xx_hal_conf_template.h"
).read_text()
config = re.sub(
    r"^#define HAL_(\w+)_MODULE_ENABLED$",
    lambda m: m[0] if m[1] in modules else "/* " + m[0] + " */",
    config,
    flags=re.M,
)
# Locally administered MAC derived from the unique MCU ID.
for n in range(1, 6):
    config = re.sub(
        rf"(#define ETH_MAC_ADDR{n}\s+)\([^)]*\)",
        rf"\g<1>(((const uint8_t *)UID_BASE)[{n - 1}] ^ ((const uint8_t *)UID_BASE)[{n + 5}])",
        config,
    )
write_changed(CONFIG / "stm32h7xx_hal_conf.h", config)
bsp_config = (
    CUBE / "Drivers/BSP/STM32H735G-DK/stm32h735g_discovery_conf_template.h"
).read_text()
bsp_config = re.sub(r"(#define USE_BSP_COM_FEATURE\s+)0U", r"\g<1>1U", bsp_config)
bsp_config += "\n/* Matches the component's default six dummy cycles; NOR is unused. */\n#define CONF_OSPI_DUMMY_CYCLES MX25LM51245G_CR2_DC_6_CYCLES\n"
write_changed(CONFIG / "stm32h735g_discovery_conf.h", bsp_config)
for component in ("ft5336", "gt911", "s70kl1281", "mx25lm51245g"):
    template = CUBE / f"Drivers/BSP/Components/{component}/{component}_conf_template.h"
    component_config = template.read_text().replace(
        "stm32xxxx_hal.h", "stm32h7xx_hal.h"
    )
    if component in ("ft5336", "gt911"):
        component_config = re.sub(
            r"(MAX_X_LENGTH\s+)800U", r"\g<1>480U", component_config
        )
        component_config = re.sub(
            r"(MAX_Y_LENGTH\s+)480U", r"\g<1>272U", component_config
        )
    write_changed(CONFIG / f"{component}_conf.h", component_config)

includes = [
    CONFIG,
    CUBE / "Drivers/CMSIS/Include",
    CUBE / "Drivers/CMSIS/Device/ST/STM32H7xx/Include",
    CUBE / "Drivers/STM32H7xx_HAL_Driver/Inc",
    CUBE / "Drivers/BSP/STM32H735G-DK",
    CUBE / "Drivers/BSP/Components/Common",
    CUBE / "Utilities/lcd",
    CUBE / "Utilities/Fonts",
]
firmware = ROOT / "firmware"
deps = BUILD / "network"
runpy.run_path(str(ROOT / "network-deps.py"))["prepare"](deps)
lwip, tls = deps / "lwip/src", deps / "mbedtls"
includes += [
    firmware,
    deps,
    deps / "phy",
    lwip / "include",
    tls / "include",
    tls / "library",
]
key = bytes.fromhex(Path(os.environ["TERMINAL_PSK_FILE"]).read_text().strip())
if len(key) != 32:
    raise ValueError("Pairing key must be 32 bytes")
address = str(ipaddress.IPv4Address(os.environ["TERMINAL_SERVER_IP"]))
write_changed(
    CONFIG / "pairing.h",
    '#define TERMINAL_SERVER_IP "'
    + address
    + '"\n'
    + "static const unsigned char pairing_key[32] = {"
    + ",".join(map(str, key))
    + "};\n",
)
(CONFIG / "pairing.h").chmod(0o600)
runpy.run_path(str(ROOT / "font-atlas.py"))["generate"](CONFIG / "font_atlas.h")
flags = [
    "-mcpu=cortex-m7",
    "-mthumb",
    "-mfpu=fpv5-d16",
    "-mfloat-abi=hard",
    "-O2",
    "-g3",
    "-ffunction-sections",
    "-fdata-sections",
    "-Wall",
    "-Wextra",
    "-Wno-unused-parameter",
    "-DSTM32H735xx",
    "-DUSE_HAL_DRIVER",
    "-DUSE_PWR_DIRECT_SMPS_SUPPLY",
    "-DUSER_VECT_TAB_ADDRESS",
]
flags += ["-I" + str(p) for p in includes]
hal = CUBE / "Drivers/STM32H7xx_HAL_Driver/Src"
sources = [ROOT / "firmware/main.c", hal / "stm32h7xx_hal.c"]
for mod in sorted(modules):
    sources.extend(sorted(hal.glob("stm32h7xx_hal_" + mod.lower() + ".c")))
    sources.extend(sorted(hal.glob("stm32h7xx_hal_" + mod.lower() + "_ex.c")))
bsp = CUBE / "Drivers/BSP/STM32H735G-DK"
sources += [
    bsp / ("stm32h735g_discovery" + suffix + ".c")
    for suffix in ("", "_lcd", "_ospi", "_ts", "_bus")
]
for component in ("ft5336", "gt911"):
    sources += [
        CUBE / f"Drivers/BSP/Components/{component}/{component}{suffix}.c"
        for suffix in ("", "_reg")
    ]
sources += [
    CUBE / "Drivers/BSP/Components/s70kl1281/s70kl1281.c",
    CUBE / "Utilities/lcd/stm32_lcd.c",
]
# stm32_lcd.c includes the font implementations directly.
sources += [
    CUBE / "Drivers/CMSIS/Device/ST/STM32H7xx/Source/Templates/system_stm32h7xx.c",
    CUBE
    / "Drivers/CMSIS/Device/ST/STM32H7xx/Source/Templates/gcc/startup_stm32h735xx.s",
]


flags += ['-DMBEDTLS_CONFIG_FILE="terminal_tls.h"']
# The Cube example enables D-cache. This firmware uses uncached DMA buffers.
driver = (deps / "ethernetif.c").read_text()
driver = driver.replace(
    "SCB_CleanDCache_by_Addr(",
    "if (SCB->CCR & SCB_CCR_DC_Msk) SCB_CleanDCache_by_Addr(",
)
driver = driver.replace(
    "SCB_InvalidateDCache_by_Addr(",
    "if (SCB->CCR & SCB_CCR_DC_Msk) SCB_InvalidateDCache_by_Addr(",
)
write_changed(CONFIG / "terminal_ethernet.c", driver)
sources += [
    firmware / "lan.c",
    firmware / "ui.c",
    CONFIG / "terminal_ethernet.c",
    deps / "phy/lan8742.c",
    lwip / "netif/ethernet.c",
]
sources += sorted((lwip / "core").glob("*.c")) + sorted(
    (lwip / "core/ipv4").glob("*.c")
)
sources += sorted((tls / "library").glob("*.c"))


def compile_one(src):
    obj = BUILD / (
        src.stem + "-" + hashlib.sha1(str(src).encode()).hexdigest()[:8] + ".o"
    )
    # Compile every source so changed headers cannot leave stale objects.
    subprocess.run(
        [str(BIN / "arm-none-eabi-gcc"), *flags, "-c", str(src), "-o", str(obj)],
        check=True,
    )
    return obj


with ThreadPoolExecutor(max_workers=6) as pool:
    objects = list(pool.map(compile_one, sources))
elf = BUILD / "konglo-display.elf"
subprocess.run(
    [
        str(BIN / "arm-none-eabi-gcc"),
        *flags,
        "-nostartfiles",
        "--specs=nano.specs",
        "--specs=nosys.specs",
        "-T",
        str(ROOT / "firmware/stm32h735.ld"),
        "-Wl,--gc-sections",
        "-Wl,-Map=" + str(BUILD / "konglo-display.map"),
        *map(str, objects),
        "-Wl,--start-group",
        "-lc",
        "-lm",
        "-Wl,--end-group",
        "-o",
        str(elf),
    ],
    check=True,
)
subprocess.run(
    [
        str(BIN / "arm-none-eabi-objcopy"),
        "-O",
        "binary",
        str(elf),
        str(BUILD / "konglo-display.bin"),
    ],
    check=True,
)
subprocess.run([str(BIN / "arm-none-eabi-size"), str(elf)], check=True)
print(elf)
