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
}
