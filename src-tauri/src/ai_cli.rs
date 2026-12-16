use crate::tools::{command, find_exe};
use serde::Serialize;
use std::io::Write;
use std::process::Stdio;

#[derive(Serialize)]
pub struct CliBackend {
    id: String,
    name: String,
    found: bool,
    path: Option<String>,
    hint: String,
    efforts: Vec<String>,
}

#[tauri::command]
pub fn detect_cli_backends() -> Vec<CliBackend> {
    let found = |id: &str| find_exe(&[id]);
    vec![
        CliBackend {
            id: "opencode".into(),
            name: "OpenCode".into(),
            found: found("opencode").is_some(),
            path: found("opencode"),
            hint: "Install the opencode CLI and run `opencode auth login`.".into(),
            efforts: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into(), "max".into()],
        },
        CliBackend {
            id: "agy".into(),
            name: "antigravity (agy)".into(),
            found: found("agy").is_some(),
            path: found("agy"),
            hint: "Install the agy CLI and sign in.".into(),
            efforts: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into(), "max".into()],
        },
        CliBackend {
            id: "codex".into(),
            name: "Codex".into(),
            found: found("codex").is_some(),
            path: found("codex"),
            hint: "Install the codex CLI and run `codex login`.".into(),
            efforts: vec!["low".into(), "medium".into(), "high".into()],
        },
        CliBackend {
            id: "claude".into(),
            name: "Claude Code".into(),
            found: found("claude").is_some(),
            path: found("claude"),
            hint: "Install the claude CLI and run `claude login`.".into(),
            efforts: vec!["low".into(), "medium".into(), "high".into(), "max".into()],
        },
    ]
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else if c != '\r' {
            out.push(c);
        }
    }
    out
}

fn exe_for(backend: &str) -> Result<String, String> {
    find_exe(&[backend]).ok_or_else(|| format!("The {backend} CLI is not installed or not on PATH."))
}

fn run_capture(exe: &str, args: &[String], stdin_prompt: Option<&str>) -> Result<(bool, String, String), String> {
    let mut cmd = command(exe);
    cmd.args(args).stdout(Stdio::piped()).stderr(Stdio::piped());
    if stdin_prompt.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start {exe}: {e}"))?;
    if let Some(prompt) = stdin_prompt {
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(prompt.as_bytes()).map_err(|e| format!("Could not send the prompt: {e}"))?;
        }
    }
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    Ok((
        output.status.success(),
        String::from_utf8_lossy(&output.stdout).into_owned(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    ))
}

#[tauri::command]
pub async fn list_cli_models(backend: String) -> Result<Vec<String>, String> {
    if backend != "opencode" && backend != "agy" {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let exe = exe_for(&backend)?;
        let (ok, stdout, stderr) = run_capture(&exe, &["models".to_string()], None)?;
        if !ok {
            return Err(format!("Could not list models: {}", stderr.trim()));
        }
        let mut models: Vec<String> = strip_ansi(&stdout)
            .lines()
            .filter_map(|line| {
                let token = line.split('\t').next().unwrap_or("").trim().to_string();
                if token.is_empty() || token.contains(' ') || token.ends_with("models...") {
                    None
                } else {
                    Some(token)
                }
            })
            .collect();
        models.dedup();
        Ok(models)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn run_cli(backend: String, model: String, effort: String, prompt: String) -> Result<String, String> {
    if !["opencode", "agy", "codex", "claude"].contains(&backend.as_str()) {
        return Err(format!("Unknown CLI backend: {backend}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let exe = exe_for(&backend)?;
        let model = model.trim().to_string();
        let effort = effort.trim().to_string();
        match backend.as_str() {
            "opencode" => {
                let mut args: Vec<String> = vec!["run".into(), "--format".into(), "default".into(), "--auto".into()];
                if !model.is_empty() {
                    let spec = if effort.is_empty() { model.clone() } else { format!("{model}#{effort}") };
                    args.push("--model".into());
                    args.push(spec);
                }
                let (ok, stdout, stderr) = run_capture(&exe, &args, Some(&prompt))?;
                let cleaned = strip_ansi(&stdout);
                let text = cleaned
                    .lines()
                    .filter(|l| !l.trim_start().starts_with("> "))
                    .collect::<Vec<_>>()
                    .join("\n")
                    .trim()
                    .to_string();
                if !ok || text.is_empty() {
                    return Err(format!("OpenCode returned no answer: {}", strip_ansi(&stderr).trim()));
                }
                Ok(text)
            }
            "agy" => {
                // shortcut: agy takes the prompt as an argument; cap it to stay below OS argv limits, pass attachments via --add-dir when upgrading.
                let mut capped = prompt.clone();
                if capped.len() > 100_000 {
                    let mut end = 100_000;
                    while !capped.is_char_boundary(end) {
                        end -= 1;
                    }
                    capped.truncate(end);
                    capped.push_str("\n\n[Prompt truncated to 100 KB]");
                }
                let mut args: Vec<String> = vec![format!("--print={capped}"), "--output-format".into(), "text".into()];
                if !model.is_empty() {
                    args.push("--model".into());
                    args.push(model.clone());
                }
                if !effort.is_empty() {
                    args.push("--effort".into());
                    args.push(effort.clone());
                }
                let (ok, stdout, stderr) = run_capture(&exe, &args, None)?;
                let text = strip_ansi(&stdout).trim().to_string();
                if !ok || text.is_empty() {
                    return Err(format!("agy returned no answer: {}", strip_ansi(&stderr).trim()));
                }
                Ok(text)
            }
            "codex" => {
                let mut args: Vec<String> = vec!["exec".into(), "--skip-git-repo-check".into()];
                if !model.is_empty() {
                    args.push("--model".into());
                    args.push(model.clone());
                }
                if !effort.is_empty() {
                    args.push("-c".into());
                    args.push(format!("model_reasoning_effort=\"{effort}\""));
                }
                args.push("-".into());
                let (ok, stdout, stderr) = run_capture(&exe, &args, Some(&prompt))?;
                let text = strip_ansi(&stdout).trim().to_string();
                if !ok || text.is_empty() {
                    return Err(format!("Codex returned no answer: {}", strip_ansi(&stderr).trim()));
                }
                Ok(text)
            }
            _ => {
                let mut args: Vec<String> = vec!["-p".into(), "--output-format".into(), "text".into()];
                if !model.is_empty() {
                    args.push("--model".into());
                    args.push(model.clone());
                }
                if !effort.is_empty() {
                    args.push("--effort".into());
                    args.push(effort.clone());
                }
                let (ok, stdout, stderr) = run_capture(&exe, &args, Some(&prompt))?;
                let text = strip_ansi(&stdout).trim().to_string();
                if !ok || text.is_empty() {
                    return Err(format!("Claude Code returned no answer: {}", strip_ansi(&stderr).trim()));
                }
                Ok(text)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
