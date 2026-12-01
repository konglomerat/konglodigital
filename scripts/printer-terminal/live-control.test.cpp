#include "live-control.hpp"
#include <cassert>
int main() {
    using Json = nlohmann::json;
    Json report = {{"subtask_id","123"},{"gcode_state","RUNNING"},{"print_error",0},{"job_attr",17}};
    assert(canControlJob(report,"task:123","pause",true));
    assert(canControlJob(report,"task:123","stop",true));
    assert(!canControlJob(report,"task:124","stop",true));
    assert(!canControlJob(report,"task:123","resume",true));
    report["gcode_state"] = "PAUSE";
    assert(canControlJob(report,"task:123","resume",true));
    assert(canControlJob(report,"task:123","stop",true));
    report["job_attr"] = 33;
    assert(!canControlJob(report,"task:123","resume",true));
    report.erase("job_attr");
    assert(!canControlJob(report,"task:123","resume",true));
    assert(canControlJob(report,"task:123","resume",false));
    report["print_error"] = 42;
    assert(!canControlJob(report,"task:123","resume",false));
    report["gcode_state"] = "FINISH";
    assert(!canControlJob(report,"task:123","stop",false));
    report["gcode_state"] = "RUNNING";
    report["subtask_id"] = "0";
    report["gcode_file"] = "plate.gcode";
    assert(controlJobKey(report).empty());
    report["gcode_start_time"] = 124;
    assert(canControlJob(report,"local:124:plate.gcode","stop",false));
    assert(!canControlJob(report,"local:120:plate.gcode","stop",false));

    Json idle = Json::parse(R"({"gcode_state":"FINISH","print_error":0,"home_flag":847201680,"hms":[],"nozzle_target_temper":0,"bed_target_temper":0,"subtask_name":"konglo-test"})");
    assert(cameraMotionIdle(idle,""));
    assert(cameraMotionIdle(idle,"konglo-test"));
    assert(!cameraMotionIdle(idle,"konglo-old"));
    for (auto key : {"gcode_state","print_error","home_flag","hms","nozzle_target_temper","bed_target_temper"}) {
        auto partial = idle;
        partial.erase(key);
        assert(!cameraMotionIdle(partial,""));
    }
    for (auto patch : { Json{{"gcode_state","RUNNING"}}, Json{{"gcode_state","PAUSE"}},
            Json{{"print_error",5}}, Json{{"hms",Json::array({1})}}, Json{{"nozzle_target_temper",220}},
            Json{{"bed_target_temper",70}}, Json{{"home_flag",-1}} }) {
        auto unsafe = idle;
        unsafe.update(patch);
        assert(!cameraMotionIdle(unsafe,""));
    }
}
