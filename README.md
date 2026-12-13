# \# Linux Hardware Q\&A Assistant

# 

# A local-first Linux Hardware Q\&A Assistant that answers natural-language questions about system hardware (CPU, RAM, RAM upgrade headroom, storage/NVMe, and GPU) using an allow-listed read-only inspection layer and a local tool-calling LLM via Ollama (qwen2.5:3b).

# 

# \## Architecture

# 

# \- Frontend (client/): React + Vite single-page chat interface (http://127.0.0.1:5173) displaying live local-processing verification, quick-test demo prompts, conversation follow-ups, and expandable tool-execution traces.

# \- Backend (server/): Node.js + Express REST API (http://127.0.0.1:3001) exposing:

# &#x20; - GET /api/health — verifies local Ollama reachability, privacy guarantees, and discovered host utilities.

# &#x20; - POST /api/chat — runs a bounded multi-round tool-calling loop with session memory and cached hardware facts.

# &#x20; - POST /api/reset — clears conversation history and cached hardware facts for a session.

# \- Local LLM Inference: Connects to a local Ollama instance (OLLAMA\_HOST, such as Windows host gateway http://<WIN\_IP>:11434 from WSL2 or http://127.0.0.1:11434 on native Linux). No external cloud APIs are called and no hardware data leaves the machine.

# 

# \## Security \& Allow-Listed Inspection

# 

# All host inspection runs strictly through server/src/tools/allowlist.js:

# 

# \- No arbitrary shell execution: Commands are invoked via execFile with shell: false, a sanitized PATH, LC\_ALL=C, a 5-second timeout, and a fixed frozen allow-list (COMMAND\_ALLOWLIST):

# &#x20; - lscpu -J / lscpu

# &#x20; - free -b

# &#x20; - lsblk -J -o NAME,SIZE,TYPE,MOUNTPOINT,MODEL,ROTA,TRAN

# &#x20; - lspci -nnk

# &#x20; - dmidecode -t memory (and sudo -n /usr/sbin/dmidecode -t memory if passwordless sudo is configured)

# \- Restricted file reads: readSafeSysFile() allows read-only access strictly under /proc/ and /sys/ while rejecting path traversal (..).

# \- Validated tool dispatch: executeValidatedTool() rejects any tool name not present in DISPATCH\_MAP with status "unauthorized".

# 

# \## Provenance \& Uncertainty Handling

# 

# Every parsed hardware attribute uses a structured { value, source, status } envelope (status in success, permission\_denied, tool\_missing, unsupported, timeout, unauthorized):

# 

# \- The system prompt instructs the model to report only fields where status === "success" and value !== null.

# \- When privileged tables such as dmidecode -t memory return permission\_denied (common in non-root or WSL2 environments), get\_memory\_upgrade\_info sets upgrade\_analysis.compatibility\_confirmed = false so the assistant explicitly states that RAM upgrade compatibility cannot be verified rather than guessing.

# 

# \## WSL2 Environment Notes

# 

# When running inside Ubuntu on WSL2:

# \- CPU \& Memory: /proc/cpuinfo, lscpu, and /proc/meminfo reflect the processor and memory exposed to the WSL2 VM.

# \- Storage (lsblk): Virtual disks (sda, sdb, etc.) exposed by the Hyper-V/WSL2 storage layer appear rather than the bare-metal NVMe controller.

# \- GPU (lspci): Virtualized DirectX paravirtualization (dxgkrnl) is reported rather than bare-metal PCIe display tables.

# \- SMBIOS (dmidecode): Typically returns permission\_denied unless run on native Linux with root or a narrowly scoped sudoers entry for /usr/sbin/dmidecode -t memory.

# 

# \## Prerequisites

# 

# \- Ubuntu / Debian Linux (native or WSL2) with curl, pciutils (lspci), dmidecode, util-linux (lsblk, lscpu), and procps (free)

# \- Node.js v20+

# \- Ollama running locally with qwen2.5:3b pulled (ollama pull qwen2.5:3b)

# 

# \## Running Unit Tests

# 

# The parser and fallback test suite uses Node's built-in test runner (node:test) with fixture inputs (covering RAM slot headroom math, permission\_denied handling, NVMe vs. SATA classification, and /proc/cpuinfo fallback):

# 

# cd \~/linux-hw-assistant/server

# npm test

# 

# \## Running the Application

# 

# \### 1. Start the Backend API (127.0.0.1:3001)

# 

# cd \~/linux-hw-assistant/server

# 

# WIN\_IP=$(ip route show | awk '/default/ {print $3}')

# for url in "http://127.0.0.1:11434" "http://${WIN\_IP}:11434"; do

# &#x20; if curl -sf "${url}/api/tags" >/dev/null; then

# &#x20;   export OLLAMA\_HOST="$url"

# &#x20;   break

# &#x20; fi

# done

# 

# OLLAMA\_MODEL="qwen2.5:3b" node src/index.js

# 

# \### 2. Start the React Frontend (127.0.0.1:5173)

# 

# In a second terminal:

# 

# cd \~/linux-hw-assistant/client

# npm run dev -- --host 127.0.0.1

# 

# Open http://127.0.0.1:5173 in your browser.

# 

# \## Performance Notes

# 

# Deterministic Linux hardware inspection completes in well under 1 second (\~50-500 ms), while end-to-end response time depends on local CPU/RAM throughput across the two-pass Ollama tool-calling loop (Round 1 tool selection + Round 2 grounded synthesis). Pre-warming the model (ollama run qwen2.5:3b "ping" --keepalive 30m) and bounding num\_ctx / num\_predict avoids cold-load delays during interactive sessions.

