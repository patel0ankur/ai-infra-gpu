# Agent Benchmarking on Amazon EKS: what does it cost to run agents?

AI agents spend most of their time **idle**: waiting for a person, a tool or the LLM. This project measures
what that idle time costs on EKS, comparing three ways to run the **same agent workload**:

| Mode | How agents run | What it costs you |
| --- | --- | --- |
| **A. Pod per session** | One always-on Pod for each session, idle or not | Memory reserved for every idle session → few sessions per node |
| **B. Pod per turn** | A new Pod for each turn, deleted after | No idle cost, but a cold start every turn, and state is lost |
| **C. Agent Substrate** | Actors on a warm `WorkerPool`; idle actors are snapshotted and resumed onto any free worker | Density of B with state kept and a much shorter wake-up (claim: < 500 ms) |
| *D. Agent Sandbox (optional)* | `kubernetes-sigs/agent-sandbox`, already in ai-on-eks (`infra/agent-sandbox`) | The ai-on-eks baseline for sandboxed agents |

Everything is **Terraform**: `terraform apply` creates the AWS side and installs Substrate; `terraform destroy`
removes it all ([docs/terraform-design.md](docs/terraform-design.md)). The EKS changes Substrate needs follow
[`csantanapr/eks-agent-substrate`](https://github.com/csantanapr/eks-agent-substrate) (reviewed, credited).
Mode C is run on each Substrate sandbox class:
**gVisor**, **microVM** (Kata on Cloud Hypervisor, m8i nested virtualization) and the **AWS Nitro sandbox**
(EKS Auto Mode isolated sandbox).

This is a standalone repo. It is kept **private until the infrastructure has passed
[`tests/infra/TEST-PLAN.md`](tests/infra/TEST-PLAN.md)**, then released by [`RELEASE.md`](RELEASE.md).
Related work: [AI on EKS → Benchmarking](https://awslabs.github.io/ai-on-eks/docs/guidance/benchmarking) covers LLM inference
only (Inference Perf: TTFT, ITL, TPS); this repo covers the agent side.

## Quick start

Needs Terraform ≥ 1.10, the AWS CLI v2 (signed in to your account) and kubectl.

```bash
cd terraform
terraform init
terraform plan -out=tfplan          # review what will be created
terraform apply tfplan              # about 15-20 minutes
aws eks update-kubeconfig --region us-east-1 --name agent-bench
kubectl get nodes

terraform destroy                   # when you are done: removes everything this project created
```

## Metrics

| Metric | Definition |
| --- | --- |
| Sessions per node | Concurrent sessions a node holds before p99 turn latency breaks the SLO |
| Wake-up latency p50 / p99 | Request arrives for an idle session → the agent starts work (A: ~0, B: Pod start, C: restore) |
| Turn latency p50 / p99 | Full turn as the user sees it |
| Activations per second | Idle → running transitions the platform sustains |
| State kept | Does the session's memory and files survive between turns? (A yes, B no, C yes) |
| **$ per 1,000 sessions per hour** | Node $/hour × nodes needed ÷ sessions × 1,000 (see `analysis/cost_model.py`) |

The workload parameters (turns per session, idle time between turns, tool run time, state size) come from
`agents/agent-sim/` and are recorded with every result.

## Layout

| Path | What it holds |
| --- | --- |
| `terraform/` | AWS (VPC, EKS, node groups, S3, IAM, ECR) and the Substrate install |
| `kubernetes/workers/` | Our benchmark `WorkerPool`s, one per sandbox class |
| `kubernetes/actors/` | `ActorTemplate` for `agent-sim` |
| `agents/counter/` | Substrate's counter demo, the first smoke test |
| `agents/agent-sim/` | The synthetic agent used by every mode: turns, idle gaps, tool runs, state that must survive |
| `modes/a-pod-per-session/`, `modes/b-pod-per-turn/` | Baselines A and B (mode C is `kubernetes/workers` + `actors`) |
| `loadgen/` | Load generator driving sessions against each mode (Locust, like Substrate's suite) |
| `analysis/` | Cost model and result plots |
| `results/` | Raw results (CSV/JSON), one folder per run, plus screenshots |
| `docs/` | Write-up, code reviews |
| `tests/infra/` | Infrastructure test plan, resource list, saved test runs |
| `third_party/` | Pinned upstream code (Substrate; eks-agent-substrate as a reference), reviewed before use; not committed |

## Ground rules

- Infrastructure and Substrate install are **Terraform only**; every `apply` comes from a reviewed `plan`.
- Resources are tagged `auto-delete=never` and `project=eks-agent-benchmarking`; the cluster is destroyed after each run.
- Region **us-east-1**. The test account also runs another EKS cluster: this project uses its own VPC (`10.20.0.0/16`; the other cluster uses `10.0.0.0/16`),
  its own cluster name (`agent-bench`) and tags, and `terraform destroy` removes only what is in this project's Terraform state.
- No public endpoints: load is generated inside the cluster; dashboards are reached by loopback port-forward.
- Third-party code is cloned into `third_party/<name>/` and reviewed before anything is installed.
- No account IDs in files (use `<account>`).
- Nothing is public until `RELEASE.md` is complete, including Amazon's open-source / publication approval.

## Status

| Step | State |
| --- | --- |
| 0. Folders, plan, cost model, resource list | done |
| 1. Review Substrate code (read only): [docs/substrate-review.md](docs/substrate-review.md) | done |
| 2. Review eks-agent-substrate (read only): [docs/platform-review.md](docs/platform-review.md); used as a reference | done |
| 3a. Terraform, AWS side: written, `validate` clean, `plan` = 76 to add / 0 change / 0 destroy | plan waiting for your check |
| 3b. Terraform, Substrate install; `terraform apply` (gVisor); counter demo suspends/resumes (screenshots); `terraform destroy`, nothing left | |
| 4. `agent-sim` + baselines A and B | |
| 5. Mode C on gVisor; then microVM and Nitro sandbox | |
| 6. Load tests, Grafana screenshots, $ per 1,000 sessions per mode and class | |
| 7. Optional: real LLM calls through Amazon Bedrock | |
| 8. Infrastructure test plan, then release | |
