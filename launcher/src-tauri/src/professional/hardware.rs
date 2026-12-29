//! Detección de hardware, recomendaciones y ajustes de Java.

use super::{read_instances, upsert_managed_instance, ManagedInstance};
use serde::Serialize;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub memory_mb: u64,
    pub cpu_threads: usize,
    pub recommended_memory_mb: u32,
    pub profile: String,
    pub render_distance: u32,
    pub simulation_distance: u32,
    pub gpu_name: String,
    pub on_battery: bool,
    pub operating_system: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemTelemetry {
    pub process_cpu_percent: f64,
    pub process_memory_mb: u64,
    pub gpu_name: String,
    pub on_battery: bool,
    pub thermal_state: String,
}

#[tauri::command]
pub fn java_presets() -> Vec<crate::java_settings::JavaPreset> {
    crate::java_settings::presets(detect_memory_mb())
}

#[tauri::command]
pub fn apply_java_preset(instance_id: String, preset: String) -> Result<ManagedInstance, String> {
    let chosen = crate::java_settings::preset(&preset, detect_memory_mb())
        .ok_or("Preset de Java desconocido")?;
    let mut instance = read_instances()?
        .into_iter()
        .find(|item| item.id == instance_id)
        .ok_or("Prepara la instancia antes de ajustar Java")?;
    instance.memory_mb = chosen.memory_mb;
    instance.jvm_args = chosen.jvm_args;
    upsert_managed_instance(instance)
}

#[tauri::command]
pub fn save_java_settings(
    instance_id: String,
    memory_mb: u32,
    jvm_args: Vec<String>,
) -> Result<ManagedInstance, String> {
    let mut instance = read_instances()?
        .into_iter()
        .find(|item| item.id == instance_id)
        .ok_or("Prepara la instancia antes de ajustar Java")?;
    instance.memory_mb = memory_mb;
    instance.jvm_args = jvm_args;
    upsert_managed_instance(instance)
}

// async: lanza procesos del sistema (PowerShell en Windows); fuera del hilo
// principal para no congelar la ventana mientras responden.
#[tauri::command(async)]
pub fn recommend_hardware_profile() -> HardwareProfile {
    let memory_mb = detect_memory_mb();
    let cpu_threads = std::thread::available_parallelism()
        .map(|v| v.get())
        .unwrap_or(4);
    let on_battery = detect_on_battery();
    let gpu_name = detect_gpu_name();
    let (profile, memory, render, simulation) = if on_battery {
        ("BATERIA", 4096, 6, 5)
    } else if memory_mb < 8192 {
        ("RAM_MINIMA", 3072, 6, 5)
    } else if memory_mb < 16384 || cpu_threads < 8 {
        ("EQUILIBRADO", 5120, 8, 6)
    } else {
        ("COMPETITIVO", 6144, 12, 8)
    };
    HardwareProfile {
        memory_mb,
        cpu_threads,
        recommended_memory_mb: memory,
        profile: profile.into(),
        render_distance: render,
        simulation_distance: simulation,
        gpu_name,
        on_battery,
        operating_system: std::env::consts::OS.into(),
    }
}

pub(crate) fn detect_gpu_name() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("system_profiler")
            .args(["SPDisplaysDataType", "-detailLevel", "mini"])
            .output()
        {
            if let Some(value) = String::from_utf8_lossy(&out.stdout)
                .lines()
                .find_map(|line| line.trim().strip_prefix("Chipset Model:").map(str::trim))
            {
                return value.into();
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut command = std::process::Command::new("powershell");
        command.creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = command.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
            "(Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name)"]).output()
        { let value = String::from_utf8_lossy(&out.stdout).trim().to_string(); if !value.is_empty() { return value; } }
    }
    "GPU detectada por el sistema".into()
}

pub(crate) fn detect_on_battery() -> bool {
    #[cfg(target_os = "macos")]
    if let Ok(out) = std::process::Command::new("pmset")
        .args(["-g", "batt"])
        .output()
    {
        return String::from_utf8_lossy(&out.stdout).contains("Battery Power");
    }
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut command = std::process::Command::new("powershell");
        command.creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = command
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$b=Get-CimInstance Win32_Battery; if($b){[int]($b.BatteryStatus -eq 1)}else{0}",
            ])
            .output()
        {
            return String::from_utf8_lossy(&out.stdout).trim() == "1";
        }
    }
    false
}

// async: lanza procesos del sistema (PowerShell en Windows); fuera del hilo
// principal para no congelar la ventana mientras responden.
#[tauri::command(async)]
pub fn system_telemetry(pid: Option<u32>) -> SystemTelemetry {
    let mut cpu = 0.0;
    let mut memory_mb = 0;
    let mut thermal_state = "Normal".to_string();
    #[cfg(target_os = "macos")]
    {
        if let Some(pid) = pid {
            if let Ok(out) = std::process::Command::new("ps")
                .args(["-o", "%cpu=,rss=", "-p", &pid.to_string()])
                .output()
            {
                let text = String::from_utf8_lossy(&out.stdout);
                let mut values = text.split_whitespace();
                cpu = values.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
                memory_mb = values
                    .next()
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(0)
                    / 1024;
            }
        }
        if let Ok(out) = std::process::Command::new("pmset")
            .args(["-g", "therm"])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if text.contains("CPU_Speed_Limit") && !text.contains("CPU_Speed_Limit = 100") {
                thermal_state = "Limitación térmica".into();
            }
        }
    }
    #[cfg(target_os = "windows")]
    if let Some(pid) = pid {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut command = std::process::Command::new("powershell");
        command.creation_flags(CREATE_NO_WINDOW);
        let script = format!("$p=Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object {{$_.IDProcess -eq {pid}}} | Select-Object -First 1; if($p){{Write-Output ($p.PercentProcessorTime.ToString() + ' ' + [math]::Round($p.WorkingSetPrivate/1MB).ToString())}}");
        if let Ok(out) = command
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &script,
            ])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            let mut values = text.split_whitespace();
            cpu = values.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
            memory_mb = values.next().and_then(|v| v.parse().ok()).unwrap_or(0);
        }
    }
    SystemTelemetry {
        process_cpu_percent: cpu,
        process_memory_mb: memory_mb,
        gpu_name: detect_gpu_name(),
        on_battery: detect_on_battery(),
        thermal_state,
    }
}

pub(crate) fn detect_memory_mb() -> u64 {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("sysctl")
            .args(["-n", "hw.memsize"])
            .output()
        {
            return String::from_utf8_lossy(&out.stdout)
                .trim()
                .parse::<u64>()
                .unwrap_or(0)
                / 1_048_576;
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(text) = std::fs::read_to_string("/proc/meminfo") {
            return text
                .lines()
                .find(|l| l.starts_with("MemTotal:"))
                .and_then(|l| l.split_whitespace().nth(1))
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0)
                / 1024;
        }
    }
    // API de Windows directa: WMI (Get-CimInstance) falla en algunos equipos
    // con «Clase no válida» y la RAM quedaba en 0, lo que limitaba todo a 2 GB.
    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        struct MemoryStatusEx {
            length: u32,
            memory_load: u32,
            total_phys: u64,
            avail_phys: u64,
            total_page_file: u64,
            avail_page_file: u64,
            total_virtual: u64,
            avail_virtual: u64,
            avail_extended_virtual: u64,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
        }
        let mut status = MemoryStatusEx {
            length: std::mem::size_of::<MemoryStatusEx>() as u32,
            memory_load: 0,
            total_phys: 0,
            avail_phys: 0,
            total_page_file: 0,
            avail_page_file: 0,
            total_virtual: 0,
            avail_virtual: 0,
            avail_extended_virtual: 0,
        };
        // SAFETY: la estructura tiene el diseño de MEMORYSTATUSEX y su tamaño
        // va en «length», como pide la API.
        if unsafe { GlobalMemoryStatusEx(&mut status) } != 0 {
            return status.total_phys / 1_048_576;
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_installed_memory() {
        // Ningún equipo que pueda correr las pruebas tiene menos de 512 MB.
        assert!(detect_memory_mb() >= 512);
    }
}
