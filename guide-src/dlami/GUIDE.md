<div class="hero">
<div class="kicker">Setup guide<span class="sep"></span><span class="grp">AWS · EC2 GPU · Amazon Linux 2023</span></div>
<div class="hero-title">AI Development Environment on a GPU Instance</div>
<p class="hero-lede">Set up a Python virtual environment, AI libraries, PyTorch, a GPU benchmark, Docker and GPU-enabled containers on an EC2 GPU instance launched from the <strong>Deep Learning Base OSS Nvidia Driver GPU AMI (Amazon Linux 2023)</strong>. Most of the work is <strong>verifying</strong> what the AMI already installed, not installing it.</p>
<div class="cta-row"><a class="btn primary" href="#1-connect-and-inspect-the-system">Start with Step 1 →</a><a class="btn" href="#environment-layers">See the layers</a><a class="btn" href="#troubleshooting">Troubleshooting</a></div>
<div class="stats">
<div class="stat"><b>g4dn.xlarge</b><span>1 × NVIDIA T4 · 16 GB GPU memory</span></div>
<div class="stat"><b>~$0.53 / hour</b><span>on-demand, us-east-1 · stop it when idle</span></div>
<div class="stat"><b>11 steps</b><span>across 3 build parts</span></div>
<div class="stat"><b>No inbound ports</b><span>connect with SSM Session Manager</span></div>
</div>
</div>

<div class="panel">
<div class="panel-head">Before you start</div>
<ul class="checklist">
<li>An EC2 GPU instance (G or P family) launched from the AMI</li>
<li>An SSH key pair, or SSM Session Manager access</li>
<li>Optional: launch the instance with <a href="ai-lab-gpu-instance.yaml">ai-lab-gpu-instance.yaml</a> (CloudFormation: private subnet, SSM access, IMDSv2, encrypted gp3)</li>
</ul>
</div>

<div class="panel">
<div class="panel-head">What the AMI already provides</div>
<div class="chips"><span class="chip ok">NVIDIA Driver</span><span class="chip ok">CUDA Toolkit(s)</span><span class="chip ok">cuDNN</span><span class="chip ok">NCCL</span><span class="chip ok">EFA</span><span class="chip ok">Docker</span><span class="chip ok">NVIDIA Container Toolkit</span><span class="chip todo">PyTorch: you install</span></div>
<p>Exact driver/CUDA versions depend on the AMI release. Check the release notes and prefer launching a newer AMI over upgrading drivers in place.</p>
</div>

# Environment Layers

<div class="vdiag" role="img" aria-label="Layers from top to bottom: application, PyTorch and AI libraries (you install), Python virtual environment (you create), NVIDIA driver and CUDA (preinstalled by the AMI), Amazon Linux 2023, EC2 GPU instance"><div class="vdiag-title">The layers, top to bottom</div><div class="vstack"><div class="vlayer"><img src="assets/icons/ui-code.svg" alt=""><b>Application</b><span>Your code</span></div><div class="vlayer hl"><img src="assets/icons/ui-package.svg" alt=""><b>PyTorch + AI libraries</b><span>You install</span></div><div class="vlayer hl"><img src="assets/icons/ui-venv.svg" alt=""><b>Python virtual environment</b><span>You create</span></div><div class="vlayer"><img src="assets/icons/ui-layers.svg" alt=""><b>NVIDIA Driver + CUDA</b><span>Preinstalled by the AMI</span></div><div class="vlayer"><img src="assets/icons/ami.svg" alt=""><b>Amazon Linux 2023</b><span>The AMI</span></div><div class="vlayer"><img src="assets/icons/ec2-instance.svg" alt=""><b>EC2 GPU instance</b><span>Hardware</span></div></div></div>

<div class="vdiag" role="img" aria-label="The host has the GPU, the NVIDIA driver, the Docker runtime and the NVIDIA Container Toolkit, which injects GPU devices and driver libraries into the container. The container has CUDA user-space libraries, the AI framework and the application"><div class="vdiag-title">Containers add</div><div class="vflow"><div class="vnode"><img src="assets/icons/ec2-instance.svg" alt=""><b>Host (AMI)</b><ul><li>NVIDIA GPU</li><li>NVIDIA Driver</li><li>Docker runtime</li><li class="hl">NVIDIA Container Toolkit</li></ul></div><div class="varrow"><small>injects GPU devices + driver libraries</small><span class="a">→</span></div><div class="vnode hl"><img src="assets/icons/ui-container.svg" alt=""><b>Container</b><ul><li>CUDA user-space libraries</li><li>AI framework</li><li>Application</li></ul></div></div></div>

The NVIDIA Container Toolkit is installed on the **host**, not inside the image. At container start it mounts the GPU device files and the host driver libraries into the container, so images only need CUDA user-space libraries, never the driver.

# 1. Connect and Inspect the System

``` bash
ssh -i <key>.pem ec2-user@<instance-public-dns>
```

``` bash
cat /etc/os-release           # Amazon Linux 2023
whoami                        # ec2-user
nvidia-smi                    # GPU model, driver version, memory
ls -d /usr/local/cuda*        # installed CUDA toolkit versions
nvcc --version                # active CUDA compiler version
```

# 2. Update Packages (with Care)

Amazon Linux 2023 uses `dnf`:

``` bash
sudo dnf check-update
sudo dnf -y upgrade --security   # apply security updates
```

> **Caution**
>
> A kernel update can break the NVIDIA kernel module until it is rebuilt. After any kernel upgrade, `sudo reboot` and confirm `nvidia-smi` still works. For major driver/CUDA changes, launch a newer DLAMI release instead.

# 3. Install Extra Linux Tools

Many basics (`curl`, `tar`, `gcc`) are already present. Add the rest:

``` bash
sudo dnf -y groupinstall "Development Tools"
sudo dnf -y install \
  wget unzip zip tar htop tree pkgconf nano vim-enhanced gnupg2
```

| Tool                | Purpose                        |
|---------------------|--------------------------------|
| `Development Tools` | Compiler and build tools       |
| `curl`, `wget`      | Network downloads              |
| `htop`              | Interactive process monitoring |
| `tree`              | Directory visualization        |
| `nano`, `vim`       | Text editors                   |
| `gnupg2`            | Package-signing support        |

# 4. Network Security

Amazon Linux 2023 does not use UFW. On EC2, use **Security Groups** as the primary firewall:

- Allow inbound **SSH (22)** only from your IP, or use **SSM Session Manager** and open no inbound ports.
- Never open application ports to `0.0.0.0/0`; reach them through an SSH or SSM tunnel.

# 5. Python Virtual Environment

AL2023's default `python3` is 3.9. Use a newer interpreter for current PyTorch:

``` bash
sudo dnf -y install python3.11 python3.11-pip python3.11-devel
python3.11 -m venv ~/ai-env
source ~/ai-env/bin/activate
which python   # should point into ~/ai-env/
python -m pip install --upgrade pip setuptools wheel
```

> Do not install packages into the system Python: `dnf` and system tools depend on it.

``` text
System Python (used by dnf)
      └── ai-env/
            ├── PyTorch
            ├── pandas
            └── Project Dependencies
```

# 6. Core AI Libraries

``` bash
python -m pip install \
  numpy pandas scipy scikit-learn matplotlib tqdm
```

These cover numerical computing, data analysis, ML, and visualization. Install only what the project needs; smaller environments are more reproducible.

# 7. NVIDIA Driver and CUDA

Preinstalled. Verify, do **not** reinstall:

``` bash
nvidia-smi
nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv
```

The "CUDA Version" in `nvidia-smi` is the **maximum** CUDA version the driver supports, not necessarily the toolkit in use.

> **CUDA note:** PyTorch pip wheels bundle their own CUDA runtime, so the host toolkit is mainly needed for compiling custom CUDA code. The driver must be new enough for the PyTorch CUDA build.

<div class="vdiag" role="img" aria-label="PyTorch stack: application, PyTorch wheel in the virtual environment with its own CUDA runtime, the host NVIDIA driver from the AMI, the GPU"><div class="vdiag-title">What PyTorch actually uses</div><div class="vstack"><div class="vlayer"><img src="assets/icons/ui-code.svg" alt=""><b>Application</b><span>Your Python code</span></div><div class="vlayer hl"><img src="assets/icons/ui-package.svg" alt=""><b>PyTorch wheel</b><span>pip, in <code>~/ai-env</code> · bundles CUDA runtime, cuDNN, NCCL, cuBLAS</span></div><div class="vlayer"><img src="assets/icons/ui-layers.svg" alt=""><b>NVIDIA Driver</b><span>AMI, host · kernel module + <code>libcuda.so</code></span></div><div class="vlayer"><img src="assets/icons/ui-gpu.svg" alt=""><b>NVIDIA GPU</b><span>Hardware</span></div></div></div>

> **Compatibility rule:** the PyTorch build's CUDA version (e.g. `cu124`) must be **≤** the "CUDA Version" shown by `nvidia-smi`. The host CUDA toolkit in `/usr/local/cuda*` is not used by pip-installed PyTorch.

# 8. PyTorch

Use the command from the **current PyTorch install page** (Linux, pip, Python, CUDA version ≤ the driver's supported CUDA). Example:

``` bash
python -m pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu124
```

Verify. This tests import, CUDA detection, GPU allocation, and GPU compute; `nvidia-smi` alone does not prove PyTorch can use the GPU:

``` bash
python - <<'PY'
import torch
print("PyTorch version:", torch.__version__)
print("CUDA available:", torch.cuda.is_available())
if torch.cuda.is_available():
    print("GPU:", torch.cuda.get_device_name(0))
    x = torch.rand((2048, 2048), device="cuda")
    y = x @ x
    torch.cuda.synchronize()
    print("GPU matrix multiplication successful:", y.shape)
PY
```

Expected: `CUDA available: True` plus the GPU name.

# 9. GPU Benchmark

Matrix multiplication is a fundamental operation in neural networks and provides a simple way to demonstrate GPU computational performance. This is intentionally a lightweight benchmark rather than a comprehensive measure of overall AI performance.

Create a file named `gpu_benchmark.py` with the following code:

``` python
import time
import torch

if not torch.cuda.is_available():
    raise RuntimeError("CUDA-compatible GPU is not available.")

device = torch.device("cuda")

print("GPU:", torch.cuda.get_device_name(0))
print("PyTorch:", torch.__version__)

x = torch.rand((10000, 10000), device=device)

# Warm up the GPU
y = x @ x
torch.cuda.synchronize()

# Run benchmark
start = time.perf_counter()

for _ in range(10):
    y = x @ x

torch.cuda.synchronize()
end = time.perf_counter()

print("Time taken:", round(end - start, 3), "seconds")
```

The initial matrix multiplication serves as a warm-up operation.

Run it inside the virtual environment:

``` bash
source ~/ai-env/bin/activate
python gpu_benchmark.py
```

# 10. Docker

Preinstalled. Verify:

``` bash
docker --version
sudo systemctl enable --now docker
sudo docker run --rm hello-world
```

`hello-world` confirms client → daemon → image pull → container create → execute.

Optional: run Docker without `sudo` (log out and back in afterwards):

``` bash
sudo usermod -aG docker ec2-user
```

> Docker group membership grants root-equivalent control of the host. Treat it as a privileged decision, not a convenience.

# 11. NVIDIA GPUs in Containers

NVIDIA Container Toolkit is preinstalled. Confirm the Docker runtime is configured, then test:

``` bash
nvidia-ctk --version
sudo nvidia-ctk runtime configure --runtime=docker   # safe to re-run
sudo systemctl restart docker
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
```

Pick a CUDA image tag no newer than the driver's supported CUDA version. If the GPU appears inside the container, containerized apps can use it.

# Troubleshooting

Troubleshoot **layer by layer**. Identify the failing layer before reinstalling anything:

| \#  | Layer                    | Verify With                                                                                                                                                                                       |
|-----|--------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| 1   | Instance / GPU           | `lspci | grep -i nvidia` (confirm a GPU instance type)                                                                                                                                            |
| 2   | OS / Kernel              | `cat /etc/os-release`, `uname -r`                                                                                                                                                                 |
| 3   | NVIDIA Driver            | `nvidia-smi`                                                                                                                                                                                      |
| 4   | Python Environment       | `which python` (should point into `~/ai-env/`)                                                                                                                                                    |
| 5   | PyTorch                  | `python -c "import torch; print(torch.cuda.is_available())"`                                                                                                                                      |
| 6   | Docker                   | `sudo docker run --rm hello-world`                                                                                                                                                                |
| 7   | NVIDIA Container Toolkit | `nvidia-container-cli info` (toolkit sees the GPU), `sudo docker info | grep -i runtimes` (shows `nvidia`), then `sudo docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi` |
| 8   | Application              | Run the workload and confirm its process appears in `nvidia-smi` with GPU memory in use                                                                                                           |

> **Tip:** Start at layer 1 and move down only after each layer passes.

| Symptom                                                       | Check                                                                                                                                                               |
|---------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `nvidia-smi` fails                                            | Is it a GPU instance type? Was the kernel upgraded without a reboot or module rebuild? If broken, relaunching from the latest AMI is usually faster than repairing. |
| `torch.cuda.is_available()` is `False` but `nvidia-smi` works | CPU-only PyTorch wheel installed, PyTorch CUDA build newer than the driver supports, or the wrong Python environment is active.                                     |
| Docker can't access GPU                                       | Verify in order: `nvidia-smi` on host → `sudo docker run hello-world` → `nvidia-ctk runtime configure` + Docker restart.                                            |
