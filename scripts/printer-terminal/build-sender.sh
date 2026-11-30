#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${1:?Absolutes Zielverzeichnis angeben}
mkdir -p "$out/include/nlohmann"
curl -fsSL --retry 2 https://raw.githubusercontent.com/bambulab/BambuStudio/v02.08.02.61/src/slic3r/Utils/bambu_networking.hpp -o "$out/include/bambu_networking.hpp"
curl -fsSL --retry 2 https://raw.githubusercontent.com/nlohmann/json/v3.11.3/single_include/nlohmann/json.hpp -o "$out/include/nlohmann/json.hpp"
echo "45d0ac80081fc60ed9cd485d9961d41066c59a3056bebdf41b0eb82f9e86a069  $out/include/bambu_networking.hpp" | shasum -a 256 -c -
echo "9bea4c8066ef4a1c206b2be5a36302f8926f7fdc6087af5d20b417d0cf103ea6  $out/include/nlohmann/json.hpp" | shasum -a 256 -c -
docker run --rm --platform linux/amd64 -v "$PWD:/src:ro" -v "$out/include:/include:ro" \
    -v "$out:/out" konglo-bambu-camera-probe:local g++ -std=c++17 -O2 -I/include /src/send.cpp -ldl -lpthread -o /out/druck-sender-linux
