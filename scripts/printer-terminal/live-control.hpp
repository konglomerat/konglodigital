#pragma once
#include <nlohmann/json.hpp>
#include <string>

inline std::string controlField(const nlohmann::json &p, const char *key) {
    auto field = p.find(key);
    if (field == p.end()) return {};
    if (field->is_string()) return field->get<std::string>();
    return field->is_number_integer() ? field->dump() : "";
}

inline std::string controlJobKey(const nlohmann::json &p) {
    for (auto key : {"subtask_id", "task_id"}) {
        const auto id = controlField(p, key);
        if (!id.empty() && id.front() != '0' && id.size() <= 24 && id.find_first_not_of("0123456789") == std::string::npos)
            return "task:" + id;
    }
    const auto start = controlField(p, "gcode_start_time"), file = controlField(p, "gcode_file");
    if (!start.empty() && start.front() != '0' && start.find_first_not_of("0123456789") == std::string::npos && !file.empty())
        return "local:" + start + ":" + file;
    return {};
}

inline bool canControlJob(const nlohmann::json &p, const std::string &key, const std::string &action, bool multiTool) {
    if (key.empty() || controlJobKey(p) != key) return false;
    const auto state = controlField(p, "gcode_state");
    const bool running = state == "RUNNING" || state == "PRINTING" || state == "PREPARE" || state == "PREPARING";
    const bool paused = state == "PAUSE" || state == "PAUSED";
    if (action == "pause") return running;
    if (action == "stop") return running || paused;
    if (action != "resume" || !paused || controlField(p, "print_error") != "0") return false;
    // Studio reserves non-FDM operations such as laser jobs for on-device resume.
    auto attr = p.find("job_attr");
    if (attr == p.end()) return !multiTool;
    return attr->is_number_integer() && ((attr->get<int>() >> 4) & 15) <= 1;
}

inline bool cameraMotionIdle(const nlohmann::json &p, const std::string &expectedJob) {
    const auto state = controlField(p, "gcode_state");
    const auto flag = p.find("home_flag");
    return (state == "IDLE" || state == "FINISH") && controlField(p, "print_error") == "0"
        && p.contains("hms") && p["hms"].is_array() && p["hms"].empty()
        && flag != p.end() && flag->is_number_unsigned() && flag->get<unsigned long long>() <= 0xffffffffULL
        && p.contains("nozzle_target_temper") && p["nozzle_target_temper"] == 0
        && p.contains("bed_target_temper") && p["bed_target_temper"] == 0
        && (expectedJob.empty() || (state == "FINISH" && controlField(p, "subtask_name") == expectedJob));
}
