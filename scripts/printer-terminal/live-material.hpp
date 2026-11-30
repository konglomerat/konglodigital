// A single-tool automated job is bound to the exact spool observed by the bridge.
#pragma once
#include <algorithm>
#include <cctype>
#include <nlohmann/json.hpp>

inline bool matchesLiveSlot(const nlohmann::json &report, const nlohmann::json &slot) {
    using Json = nlohmann::json;
    const auto equalNumber = [](const Json &value, double expected) {
        if (value.is_number()) return value.get<double>() == expected;
        if (!value.is_string()) return false;
        const auto text = value.get<std::string>();
        size_t consumed = 0;
        const double parsed = std::stod(text, &consumed);
        return consumed == text.size() && parsed == expected;
    };
    const auto present = [](const std::string &bits, int bit) {
        if (bits.empty() || bits.find_first_not_of("0123456789abcdefABCDEF") != std::string::npos) return false;
        const auto offset = static_cast<size_t>(bit / 4);
        if (offset >= bits.size()) return false;
        return (std::stoi(bits.substr(bits.size() - 1 - offset, 1), nullptr, 16) & (1 << (bit % 4))) != 0;
    };
    const auto matches = [&](const Json &tray) {
        auto rgba = tray.at("tray_color").get<std::string>();
        std::transform(rgba.begin(), rgba.end(), rgba.begin(), [](unsigned char c){return std::toupper(c);});
        return rgba == slot.at("color").get<std::string>() + "FF" &&
               tray.at("tray_type") == slot.at("type") && tray.at("tray_info_idx") == slot.at("profile");
    };
    try {
        if (!equalNumber(report.at("nozzle_diameter"), slot.at("nozzle").get<double>())) return false;
        const auto &ams = report.at("ams");
        if (slot.at("source") == "external")
            return equalNumber(ams.at("tray_now"), 254) && equalNumber(report.at("hw_switch_state"), 1) && matches(report.at("vt_tray"));
        const int id = slot.at("id").get<int>();
        if (slot.at("source") != "ams" || id < 0 || id > 15 ||
            !present(ams.at("ams_exist_bits"), id / 4) || !present(ams.at("tray_exist_bits"), id)) return false;
        for (const auto &unit : ams.at("ams")) {
            if (!equalNumber(unit.at("id"), id / 4)) continue;
            for (const auto &tray : unit.at("tray"))
                if (equalNumber(tray.at("id"), id % 4)) return matches(tray);
        }
    } catch (const std::exception &) { return false; }
    return false;
}
