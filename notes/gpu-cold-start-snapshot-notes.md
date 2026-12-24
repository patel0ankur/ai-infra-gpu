# KB: GPU cold start and NVIDIA Snapshot (parked for later)

Notes from 11 Nov 2026. Not part of the guides; kept here to revisit.
Source: https://github.com/ai-dynamo/snapshot (Apache 2.0, created July 2026, part of NVIDIA Dynamo).

## Follow-up project (after the RAG work)

Once the RAG work is done, it could make a good follow-up project on our cluster: **measure vLLM's cold start, then its restore time with Snapshot.**

Plan sketch:

1. Measure the vLLM cold start today, split by stage: image pull, container start, weights loaded, CUDA ready, `/health` OK.
   Known so far: image pull **4 m 51 s** (9.2 GB) on a fresh node; model load **~1.5 min** for Qwen2.5-0.5B.
2. Meet the prerequisites (see below), mainly switching from the standalone NVIDIA device plugin to the **GPU Operator 26.3+**, and an S3 bucket for snapshots.
3. Install Snapshot (Helm), checkpoint one ready vLLM Pod (`PodSnapshot` or `SnapshotJob`), restore a new Pod with `nvidia.com/restore-from`.
4. Compare: time to first answer, cold vs restored. Try a bigger model too, where the gap is larger.

## What Snapshot is

Like **hibernating a laptop, but for a GPU Pod**: save a fully initialized Pod's running state (CPU and GPU memory) once, then start new replicas from it in seconds instead of minutes.

| Step | How |
| --- | --- |
| Checkpoint | Pause a ready Pod; CPU memory saved with **CRIU**, GPU memory with **`cuda-checkpoint`**; written to RWX storage or **S3** |
| Restore | New Pod annotated `nvidia.com/restore-from: <snapshot>` resumes from that state, skipping weight loading and warm-up |

Kubernetes resources: `PodSnapshot`, `PodSnapshotContent` (system-managed), `SnapshotJob`, and the `nvidia.com/restore-from` annotation. Installs as a Helm chart: an operator plus a **privileged agent DaemonSet** on GPU nodes.

## Helps / doesn't help

| Helps | Doesn't help |
| --- | --- |
| Autoscaling: replica N+1 ready in seconds | Container **image pull** time (needs a pull-through cache, pre-pull, or SOCI) |
| Scale to zero, then wake fast | Different hardware: restore needs the **same GPU model and driver** |
| Faster restarts and reschedules | Multi-node models (single node only for now); vGPU |

## Fit with our cluster

| Requirement | Ours |
| --- | --- |
| NVIDIA driver 580+ | ✅ 580.178 |
| Linux kernel 5.13+, containerd | ✅ AL2023 |
| MIG disabled | ✅ (A10G has no MIG) |
| Shared store (RWX or S3) | ✅ S3 easy to add |
| NVIDIA GPU Operator 26.3+ | ❌ we use the standalone device plugin |
| Privileged Pods | ⚠️ allowed, but a security trade-off |

Status: APIs may still change; not recommended for production-critical workloads yet.

## Interview answer: "How would you cut GPU cold start?"

Three layers:

1. **Image**: pull-through cache, pre-pull DaemonSet, lazy loading (SOCI).
2. **Weights**: load from S3 or local NVMe instead of Hugging Face (e.g. Run:ai Model Streamer).
3. **Initialization**: skip it entirely with checkpoint/restore (Snapshot).
