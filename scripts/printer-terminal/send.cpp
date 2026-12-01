// Bambu Studio's authenticated cloud-print interface. Credentials arrive on stdin.
// The probe performs login, subscription and a live status read only.
#include <nlohmann/json.hpp>
#include <cstring>
using Json=nlohmann::json;
#include "bambu_networking.hpp"
#include "live-material.hpp"
#include "live-control.hpp"
#include <atomic>
#include <chrono>
#include <deque>
#include <dlfcn.h>
#include <iostream>
#include <mutex>
#include <thread>
#include <unistd.h>

using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
static std::mutex callbacksLock;
static std::deque<std::function<void()>> callbacks;
static void pump() {
    std::deque<std::function<void()>> ready;
    { std::lock_guard<std::mutex> guard(callbacksLock); ready.swap(callbacks); }
    for (auto &fn : ready) fn();

    std::this_thread::sleep_for(25ms);
}
template<typename T> T api(void *lib, const char *name) {
    void *p = dlsym(lib, name);
    if (!p) std::_Exit(10);
    return reinterpret_cast<T>(p);
}
static long long nowMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now().time_since_epoch()).count();
}
static void diag(const char *key,int v) { dprintf(STDERR_FILENO,"TERMINAL %s %d\n",key,v); }
int main(int argc, char **argv) {
    alarm(145);
    if (argc != 2 || (strcmp(argv[1],"probe") && strcmp(argv[1],"print") && strcmp(argv[1],"control") && strcmp(argv[1],"position"))) return 2;
    const bool position = !strcmp(argv[1],"position");
    const bool control = !strcmp(argv[1],"control");
    const bool probe = !strcmp(argv[1],"probe");
    std::string input;
    if (!std::getline(std::cin,input)) return 2;
    auto cfg=Json::parse(input,nullptr,false);
    if (!cfg.is_object()) return 2;
    const auto device=cfg.at("device").get<std::string>(), session=cfg.at("directory").get<std::string>();
    const std::string version="02.08.02.61";
    const char *sdk = std::getenv("KONGLO_SDK_DIRECTORY");
    const std::string plugin = std::string(sdk ? sdk : "/sdk") + "/libbambu_networking.so";
    void *lib=dlopen(plugin.c_str(),RTLD_LOCAL|RTLD_NOW);
    if (!lib) return 10;
    if(api<std::string(*)()>(lib,"bambu_network_get_version")()!=BAMBU_NETWORK_AGENT_VERSION) return 10;
    using Str=std::string;
    auto start=api<int(*)(void*,BBL::PrintParams,BBL::OnUpdateStatusFn,BBL::WasCancelledFn,BBL::OnWaitFn)>(lib,"bambu_network_start_print");
    auto agent=api<void*(*)(Str)>(lib,"bambu_network_create_agent")(session);
    if (!agent) return 10;
    api<int(*)(void*,Str)>(lib,"bambu_network_set_config_dir")(agent,session);
    api<int(*)(void*)>(lib,"bambu_network_init_log")(agent);
    api<int(*)(void*,BBL::OnHttpErrorFn)>(lib,"bambu_network_set_on_http_error_fn")(agent,[](unsigned code,Str){diag("http",code);});
    api<int(*)(void*,Str,Str)>(lib,"bambu_network_set_cert_file")(agent,sdk ? sdk : "/etc/ssl/certs",sdk ? "slicer_base64.cer" : "ca-certificates.crt");
    api<int(*)(void*,std::map<Str,Str>)>(lib,"bambu_network_set_extra_http_header")(agent,
      {{"X-BBL-Client-Name","BambuStudio"},{"X-BBL-Client-Type","slicer"},{"X-BBL-Client-Version",version},{"X-BBL-OS-Type","linux"},{"X-BBL-Language","en-US"}});
    api<int(*)(void*,Str)>(lib,"bambu_network_set_country_code")(agent,"DE");
    api<int(*)(void*,BBL::GetCountryCodeFn)>(lib,"bambu_network_set_get_country_code_fn")(agent,[]{return "DE";});
    api<int(*)(void*,BBL::QueueOnMainFn)>(lib,"bambu_network_set_queue_on_main_fn")(agent,[](std::function<void()> fn){
        std::lock_guard<std::mutex> guard(callbacksLock); callbacks.push_back(std::move(fn));
    });
    std::atomic<bool> connected{false}, idle{false}, sentStage{false};
    std::atomic<long long> seen{0};
    api<int(*)(void*,BBL::OnServerConnectedFn)>(lib,"bambu_network_set_on_server_connected_fn")(agent,[&](int rc,int reason){ diag("callback",rc);diag("reason",reason);connected=rc==0; });
    const bool checkMaterial = cfg.contains("expectedSlot");
    const auto expectedNozzles = checkMaterial ? Json::parse(cfg.at("nozzles").get<std::string>()) : Json::array();
    std::atomic<bool> materialOK{!checkMaterial};
    Json liveReport = Json::object();
    std::mutex reportLock;
    const Str sequence = std::to_string(nowMs());
    std::atomic<bool> accepted{false}, rejected{false};
    Str motionSequence;
    const auto expectedJob = cfg.value("expectedJob", Str{});
    bool motionStarted = false, motionInterrupted = false;
    BBL::OnMessageFn message=[&](Str id, Str report) {
        if (id!=device) return;
        auto root=Json::parse(report,nullptr,false);
        if (!root.is_object() || !root.contains("print") || !root["print"].is_object()) return;
        const auto &p=root["print"];
        if (position) {
            std::lock_guard<std::mutex> lock(reportLock);
            if (controlField(p,"command") == "gcode_line" && !motionSequence.empty()
                && controlField(p,"sequence_id") == motionSequence) {
                const auto result = controlField(p,"result");
                accepted = (result == "SUCCESS" || result == "success") && (!p.contains("err_code") || controlField(p,"err_code") == "0");
                rejected = !accepted;
            }
            if (controlField(p,"command") != "push_status") return;
            liveReport.merge_patch(p);
            if (motionStarted && !cameraMotionIdle(liveReport, expectedJob)) motionInterrupted = true;
            if (p.contains("gcode_state") && p.contains("home_flag") && p.contains("print_error") && p.contains("hms")
                && p.contains("bed_target_temper") && p.contains("nozzle_target_temper")) seen = nowMs();
            return;
        }
        if (control) {
            if (controlField(p,"sequence_id") == sequence && controlField(p,"command") == cfg.at("action")) {
                const auto result = controlField(p, "result");
                accepted = result == "success" || result == "SUCCESS" || result == "succeed";
                rejected = result == "fail" || result == "FAIL" || result == "FAILED";
            }
            if (controlField(p,"command") != "push_status") return;
            // Bind state and identity to the same full report.
            if (p.contains("gcode_state") && !controlJobKey(p).empty()) {
                std::lock_guard<std::mutex> lock(reportLock);
                liveReport = p;
                seen = nowMs();
            }
            return;
        }
        if (checkMaterial) {
            if (p.value("command", std::string{}) != "push_status") return;
            std::lock_guard<std::mutex> lock(reportLock);
            liveReport.merge_patch(p);
            materialOK = matchesLiveSlot(liveReport, cfg.at("expectedSlot"), expectedNozzles);
        }
        if (p.contains("gcode_state") && p["gcode_state"].is_string()) {
            idle=p["gcode_state"]=="IDLE" || p["gcode_state"]=="FINISH";
            seen=nowMs();
        }
        if (p.contains("print_error") && p["print_error"]!=0 && p["print_error"]!="0") idle=false;
    };
    api<int(*)(void*,BBL::OnMessageFn)>(lib,"bambu_network_set_on_message_fn")(agent,message);
    api<int(*)(void*,BBL::OnMessageFn)>(lib,"bambu_network_set_on_user_message_fn")(agent,message);
    diag("start",api<int(*)(void*)>(lib,"bambu_network_start")(agent));
    diag("login",api<int(*)(void*,Str)>(lib,"bambu_network_change_user")(agent,cfg.at("login").get<std::string>()));
    if (!api<bool(*)(void*)>(lib,"bambu_network_is_user_login")(agent)) std::_Exit(14);
    diag("cert",api<int(*)(void*)>(lib,"bambu_network_update_cert")(agent));
    for(int i=0;i<60;i++) pump();
    diag("connect",api<int(*)(void*)>(lib,"bambu_network_connect_server")(agent));
    auto deadline=Clock::now()+20s;
    while (!connected && Clock::now()<deadline) pump();
    if (!connected) std::_Exit(11);
    api<void(*)(void*,bool)>(lib,"bambu_network_enable_multi_machine")(agent,true);
    api<int(*)(void*,Str)>(lib,"bambu_network_start_subscribe")(agent,"app");
    api<int(*)(void*,std::vector<Str>)>(lib,"bambu_network_add_subscribe")(agent,{device});
    api<int(*)(void*,Str)>(lib,"bambu_network_set_user_selected_machine")(agent,device);
    api<void(*)(void*,Str,bool)>(lib,"bambu_network_install_device_cert")(agent,device,false);
    auto refresh=api<int(*)(void*,Str,Str,int,int)>(lib,"bambu_network_send_message");
    auto poll=[&](){refresh(agent,device,R"({"pushing":{"sequence_id":"8001","command":"pushall","version":1,"push_target":1}})",0,0);};
    for(int i=0; (!seen || !materialOK) && i<400; i++){if(i%80==0) poll(); pump();}
    if (!seen) std::_Exit(12);
    if (!materialOK) std::_Exit(15);
    if (probe) std::_Exit(0);
    const auto latestStart = cfg.value("deadlineMs", 0LL);
    auto expired = [&](){
        const auto wall = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count();
        return latestStart && wall >= latestStart;
    };
    if (position) {
        const Str user = api<Str(*)(void*)>(lib,"bambu_network_get_user_id")(agent);
        auto safe = [&]() { // caller holds reportLock
            return connected && !motionInterrupted && nowMs()-seen <= 5000 && cameraMotionIdle(liveReport, expectedJob);
        };
        auto sendMotion = [&](const Str &code, const Str &seq, bool requireHomed) {
            {
                std::lock_guard<std::mutex> lock(reportLock);
                if (user.empty() || !safe() || (!motionStarted && expired()) ||
                    (requireHomed && (liveReport["home_flag"].get<unsigned>() & 7) != 7)) std::_Exit(motionStarted ? 20 : 16);
                motionSequence = seq;
                accepted = rejected = false;
                motionStarted = true;
            }
            Json cmd = {{"print",{{"command","gcode_line"},{"param",code},{"sequence_id",seq},{"user_id",user}}}};
            if (refresh(agent,device,cmd.dump(),0,0) != 0) std::_Exit(20);
            for (int i=0; i<320 && !accepted && !rejected; ++i) pump();
            if (!accepted) std::_Exit(20);
        };
        auto awaitHomed = [&](long long after, int timeoutMs) {
            const auto deadlineMs = nowMs() + timeoutMs;
            for (int i=0; nowMs() < deadlineMs; ++i) {
                if (i%60 == 0) poll();
                pump();
                std::lock_guard<std::mutex> lock(reportLock);
                if (motionInterrupted || !connected) std::_Exit(20);
                if (seen > after && safe() && (liveReport["home_flag"].get<unsigned>() & 7) == 7) return;
            }
            std::_Exit(20);
        };
        // Require a second full status after our own poll, even if the SDK had a cached first report.
        const auto requestedAt = nowMs();
        poll();
        for (int i=0; i<200 && seen <= requestedAt; ++i) pump();
        if (seen <= requestedAt) std::_Exit(12);
        bool homed;
        {
            std::lock_guard<std::mutex> lock(reportLock);
            if (!safe() || expired() || !latestStart) std::_Exit(16);
            homed = (liveReport["home_flag"].get<unsigned>() & 7) == 7;
        }
        if (!homed) {
            sendMotion("G28\n", sequence, false);
            awaitHomed(nowMs(), 35'000);
        }
        sendMotion("M211 S\nM211 X1 Y1 Z1\nM1002 push_ref_mode\nG90\nG1 Z60 F300\nM400\n"
                   "G1 X5 Y90 F600\nM400\nM1002 pop_ref_mode\nM211 R\n", std::to_string(std::stoll(sequence)+1), true);
        awaitHomed(nowMs(), 8'000);
        std::_Exit(0);
    }
    if (control) {
        const Str target = cfg.at("jobKey"), action = cfg.at("action");
        {
            std::lock_guard<std::mutex> lock(reportLock);
            if (!connected || expired() || nowMs()-seen>5000 || !canControlJob(liveReport,target,action,cfg.at("multiTool").get<bool>())) std::_Exit(16);
        }
        Json command = {{"print", {{"command",action},{"param",""},{"sequence_id",sequence}}}};
        const auto sentAt = nowMs();
        if (refresh(agent,device,command.dump(),1,0) != 0) std::_Exit(20);
        for (int i=0; i<480 && !accepted && !rejected; ++i) {
            if (i%80 == 0) poll();
            pump();
            std::lock_guard<std::mutex> lock(reportLock);
            if (seen <= sentAt || controlJobKey(liveReport) != target) continue;
            const auto state = controlField(liveReport, "gcode_state");
            if ((action == "pause" && (state == "PAUSE" || state == "PAUSED")) ||
                (action == "resume" && (state == "RUNNING" || state == "PRINTING")) ||
                (action == "stop" && (state == "FAILED" || state == "IDLE"))) std::_Exit(0);
        }
        std::_Exit(rejected ? 16 : accepted ? 0 : 20);
    }
    if (expired() || !idle || nowMs()-seen>15000) std::_Exit(13);
    BBL::PrintParams params{};
    params.dev_id=device; params.dev_name=cfg.at("printerName").get<std::string>();
    params.filename=cfg.at("file").get<std::string>(); params.config_filename=cfg.at("configFile").get<std::string>();
    params.project_name=params.task_name=params.preset_name=cfg.at("job").get<std::string>();
    params.plate_index=cfg.at("plate").get<int>(); params.connection_type="cloud";
    params.print_type="from_normal"; params.task_use_ams=cfg.at("ams").get<bool>();
    params.ams_mapping=cfg.at("mapping").get<std::string>(); params.ams_mapping_info=cfg.at("mappingInfo").get<std::string>();
    params.ams_mapping2=cfg.at("mapping2").get<std::string>();
    params.nozzles_info=cfg.at("nozzles").get<std::string>();
    params.task_bed_leveling=true; params.task_flow_cali=true;
    params.task_bed_type=cfg.at("bedType").get<std::string>();
    params.use_ssl_for_ftp=params.use_ssl_for_mqtt=true;
    std::atomic<bool> done{false};
    int result=-1;
    auto cancelled=[&](){return !sentStage && (expired() || !materialOK || !idle || nowMs()-seen>25000 || !connected);};
    // The process boundary distinguishes preflight refusal from an ambiguous SDK result.
    std::thread worker([&](){
        result=start(agent,params,[&](int stage,int,Str){ if(stage==BBL::PrintingStageSending)sentStage=true; },
                     cancelled,[](int,Str){return true;});
        done=true;
    });
    for(int i=0;!done;i++){ if(i%160==0) poll();pump(); }
    worker.join();std::_Exit(result==0?0:20);
}
