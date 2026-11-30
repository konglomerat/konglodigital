"""Fetch and verify the board driver, lwIP and Mbed TLS into the build cache."""

import hashlib
import io
import tarfile
from pathlib import Path
from urllib.request import urlopen

CUBE = "https://raw.githubusercontent.com/STMicroelectronics/STM32CubeH7/8ec3113d4039d30ba9dc2bf0cb6eefc756b48d06/Projects/STM32H735G-DK/Applications/LwIP/LwIP_TCP_Echo_Server/"
ARCHIVES = (
    (
        "lwip",
        "https://codeload.github.com/lwip-tcpip/lwip/tar.gz/refs/tags/STABLE-2_2_1_RELEASE",
        "ce0b7461c0ad9602c376f0bf07c5eb7253b48c7bf66f011c6bf3e2a96731c539",
    ),
    (
        "mbedtls",
        "https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-3.6.8/mbedtls-3.6.8.tar.bz2",
        "bc54b818e87f49c0b3281dd85d24adaede0e63b4e822e3fbd49c005a38b9595b",
    ),
    (
        "phy",
        "https://codeload.github.com/STMicroelectronics/stm32-lan8742/tar.gz/1ce7c19488f0f6d44a2c1dc7033a23e88cd0bbc8",
        "91241e60317886bbe39251af58b4a1a6a5f5555cfb0240fe4513d8d770bb7282",
    ),
)
FILES = (
    (
        "Src/ethernetif.c",
        "06c70900ede8651430b46daed5d090f969acd7726bb1ef16ef3acc6caf755480",
    ),
    (
        "Inc/ethernetif.h",
        "39673d2009a52a72ceeae1633505301a438b0cb14ad64a754fc52af5cf674eae",
    ),
)


def download(url, digest):
    with urlopen(url, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Unexpected checksum: " + url)
    return data


def prepare(dest):
    dest.mkdir(exist_ok=True)
    for name, url, digest in ARCHIVES:
        target = dest / name
        if (target / ".source").is_file() and (
            target / ".source"
        ).read_text() == digest:
            continue
        with tarfile.open(fileobj=io.BytesIO(download(url, digest))) as archive:
            root = Path(archive.getmembers()[0].name).parts[0]
            archive.extractall(dest, filter="data")
            (dest / root).rename(target)
        (target / ".source").write_text(digest)
    for path, digest in FILES:
        target = dest / Path(path).name
        if (
            not target.exists()
            or hashlib.sha256(target.read_bytes()).hexdigest() != digest
        ):
            target.write_bytes(download(CUBE + path, digest))
