<div class="hero">
<div class="kicker">Hands-on guide<span class="sep"></span><span class="grp">AWS · EKS · GPU · LLM · Gateway API</span></div>
<div class="hero-title">Serve an LLM on EKS GPUs behind Envoy Gateway</div>
<p class="hero-lede">Starting from an empty AWS account, you will build a GPU cluster with CloudFormation, run an open model with vLLM on NVIDIA GPUs, put a small AI app in front of it, and add Envoy (Kubernetes Gateway API) behind an AWS Network Load Balancer for routing, rate limiting, retries and LLM-friendly load balancing. Every step explains <strong>why</strong> it exists and shows the real results.</p>
<div class="cta-row"><a class="btn primary" href="01-concepts.html">Start with the concepts →</a><a class="btn" href="02-cluster.html">Skip to the build</a><a class="btn" href="#architecture">See the architecture</a></div>
<div class="stats">
<div class="stat"><b>~$2.40 / hour</b><span>as built · delete it when done</span></div>
<div class="stat"><b>2 × NVIDIA A10G</b><span>g5.xlarge GPU nodes</span></div>
<div class="stat"><b>25 steps</b><span>across 5 build parts</span></div>
<div class="stat"><b>~9K tokens/s</b><span>2 GPUs, measured</span></div>
</div>
</div>

<div class="panel">
<div class="panel-head">Before you start</div>
<ul class="checklist">
<li>An AWS account you can create resources in (sandbox or dev, <strong>not production</strong>)</li>
<li>AWS CLI with working credentials</li>
<li>A GPU quota of at least <strong>8 vCPUs</strong> for "Running On-Demand G and VT instances" (2 × g5.xlarge × 4 vCPUs); Step 2 shows how to check it</li>
<li>Tools: <code>kubectl</code>, <code>helm</code>, <code>jq</code>, <code>envsubst</code> (gettext), <code>cfn-lint</code></li>
<li>Docker with <code>buildx</code>, to build the app image</li>
<li>A Linux terminal</li>
<li>Basic familiarity with containers. Kubernetes terms are explained as you go: hover any dotted word</li>
<li>The project files in <code>eks-gpu-llm-inference/</code>, next to this guide</li>
</ul>
<p><strong>Cost:</strong> roughly <strong>$2.40/hour</strong> as built (EKS control plane, 2 × m6i.large, <strong>2 × g5.xlarge</strong>, NAT gateway, 1 NLB). One GPU node: ~$1.35/hour. GPU node group at 0: ~$0.36/hour. Prices vary by Region. Follow <a href="#clean-up">Clean Up</a> when you're done.</p>
</div>

# What It Takes to Serve a Model on EKS

Running a model on Kubernetes is ordinary Kubernetes plus a few GPU-specific pieces, a safe way in, and a way to see what the GPUs are doing. Each row below is built in the steps shown.

| Piece | Step | In one line |
| --- | --- | --- |
| **GPU nodes**, tainted (g5.xlarge, NVIDIA A10G) | 2 | Workers with a GPU; the taint keeps ordinary Pods off them |
| **NVIDIA device plugin** | 2 | Lets Pods request `nvidia.com/gpu: 1` |
| **vLLM** | 3 | Loads the model onto the GPU and serves an OpenAI-compatible API |
| **The AI app** (chat-api) | 4 | Your API in front of the model, on CPU nodes, holding the model's key |
| **AWS Load Balancer Controller** + **NLB** | 5, 7, 11 | The entry point from outside, open only to your IP |
| **Envoy gateways** (Gateway API) | 6–10 | Routing and rate limits at the edge; least-request balancing across the GPUs |
| **Rate limits and backpressure** | 12–13 | Refuse excess requests early (429 / 503) |
| **Monitoring** (DCGM, Prometheus, Grafana, alerts) | 14–25 | See and alert on the GPUs, the model server and the gateways |

What each piece is and why you need it is in the [Architecture](#architecture) table; what breaks without it is in [Why This Architecture](#why-this-architecture).

> **Tip:** a running container is not a ready model. vLLM has to pull a large image (9.2 GB here) and load the weights onto the GPU before it can answer, so Kubernetes only sends traffic once the readiness probe passes.

# Why AI Inference Is Different

One copy of the model on one GPU works until it crashes, traffic grows, or one client floods it. So the build runs **two replicas on two GPUs** and puts gateways in front of them. GPU inference adds constraints a normal web API doesn't have:

* **Requests are expensive and uneven.** A 10-token prompt and a 4,000-token prompt cost very different GPU time, so round-robin overloads some replicas. *Least-request* balancing helps.
* **Startup is slow.** Loading weights and allocating GPU memory takes seconds to minutes, which is why readiness probes matter.
* **Capacity is scarce.** GPUs are expensive and limited, so excess load is refused early (rate limiting, backpressure) instead of queuing.
* **Releases are risky.** A new model can be "up" but give worse answers or higher latency, so roll it out to a slice of traffic first.

# How Requests Reach the Model

Two kinds of load balancer sit in front of the model, and the build uses both:

| | Layer 4: **NLB** | Layer 7: **Envoy** |
| --- | --- | --- |
| Sees | IP address and port only | Each HTTP request: path, headers |
| Used here for | The single entry point from outside | Routing, rate limits, retries, and least-request balancing across the GPUs |

The [Architecture](#architecture) diagram shows the full path, hop by hop.

# Architecture

How one request travels, from your laptop to a GPU and back. The green numbers are the hops; everything else supports them.

<figure class="arch-figure" id="architecture-diagram">
<div class="arch-embed"></div>
<figcaption>EKS across 3 Availability Zones · nodes in private subnets · GPU nodes tainted for GPU workloads only · nothing but the NLB is reachable from outside. The dashed boxes are not in the request path; the monitoring stack is shown in detail in <a href="#14-monitoring-architecture">Step 14</a>.</figcaption>
</figure>

<ol class="hops">
<li><span class="hn">1</span><span><strong>Client → internet gateway.</strong> Only your IP is allowed in (security group). For local tests there is also a bypass URL on <code>127.0.0.1:8080</code> that port-forwards straight to Envoy.</span></li>
<li><span class="hn">2</span><span><strong>NLB → Envoy public-gw.</strong> The Layer 4 NLB forwards TCP to the Envoy Pod IPs. It never reads HTTP.</span></li>
<li><span class="hn">3</span><span><strong>Envoy public-gw → chat-api.</strong> Layer 7: routes only <code>/v1/ask</code> and <code>/healthz</code>, rate-limits, retries safely, 120 s timeout.</span></li>
<li><span class="hn">4</span><span><strong>chat-api → Envoy llm-gw.</strong> The app validates input, adds the system prompt, caps concurrency and holds the LLM key.</span></li>
<li><span class="hn">5</span><span><strong>Envoy llm-gw → vLLM ×2.</strong> Internal only. Sends each request to the least-busy GPU replica and ejects failing ones.</span></li>
</ol>

> **Why not NLB → chat-api directly?** The NLB is Layer 4: it forwards TCP connections and never reads HTTP. Envoy `public-gw` adds what the front door needs per request: only `/v1/ask` and `/healthz` exposed (404 otherwise), rate limiting (429 before the app does any work), timeouts and safe retries, and per-request load balancing across chat-api Pods. `llm-gw` is needed either way, to balance uneven GPU requests.

| Piece | What it is | Why you need it |
| --- | --- | --- |
| **EKS** | Managed Kubernetes control plane | Runs and heals replicas for you; you don't operate etcd or the API server |
| **System node group** (2 × m6i.large) | CPU workers in private subnets | Runs the app, Envoy, controllers, without taking GPU capacity |
| **GPU node group** (2 × g5.xlarge) | NVIDIA A10G workers, tainted | Only GPU workloads (vLLM) land here |
| **NVIDIA device plugin** | DaemonSet on GPU nodes | Makes `nvidia.com/gpu` schedulable |
| **vLLM** | LLM server (OpenAI-compatible API) | Loads the model onto the GPU; continuous batching |
| **chat-api** | The AI app (FastAPI) | Owns the API contract and holds the LLM key; callers never touch vLLM |
| **ECR** | Private container registry | Holds the chat-api image |
| **AWS Load Balancer Controller** | Controller that creates NLBs/ALBs | Turns Envoy's `LoadBalancer` Service into an NLB with Pod-IP targets and source-IP restriction |
| **Gateway API** | Standard Kubernetes API: `GatewayClass`, `Gateway`, `HTTPRoute` | The successor to Ingress: role-oriented (platform owns Gateways, apps own routes), portable, richer |
| **Envoy Gateway** | Gateway API implementation | Turns each `Gateway` into a fleet of Envoy proxy Pods |
| **Envoy `public-gw`** | Public L7 proxy behind the NLB | Routing, rate limiting, timeouts, retries at the edge |
| **Envoy `llm-gw`** | Internal L7 proxy | LLM-friendly balancing (least-request), ejects failing replicas, caps load on the GPUs |
| **DCGM Exporter** | DaemonSet on GPU nodes | Publishes GPU utilization, Tensor Core use, memory, temperature, power and errors; Kubernetes can't see inside the GPU |
| **Prometheus** + **Alertmanager** | Metrics database and alert router on the system nodes | Scrapes vLLM, DCGM and Envoy every 15 s, evaluates GPU alert rules, routes alerts that fire |
| **Grafana** | Dashboards over Prometheus | Three views: GPU hardware, the vLLM workload on each GPU, and the Envoy gateways (Steps 14–25) |
| **Readiness / liveness probes** | Health endpoints Kubernetes polls | Traffic only reaches loaded models and ready apps |
| **PDB** | PodDisruptionBudget | Node drains never remove all app replicas |

> **Gateway API is configuration, not a hop.** Traffic flows only through the **data plane** (NLB, Envoy Pods). The `Gateway`/`HTTPRoute` objects are read by **controllers** (Envoy Gateway, AWS Load Balancer Controller), which program that data plane.

> **Security choices in this build**
>
> The NLB accepts traffic **only from your IP** (`MY_CIDR`). The LLM and internal Envoy are **ClusterIP only**, and vLLM rejects calls without its API key. The raw LLM API is **not routed** on the public gateway (404). Nodes sit in private subnets. The bypass URL binds to **127.0.0.1** only. The app has **no user authentication**: fine for a single-IP test, never for a shared endpoint. See [Next Steps](#next-steps) for auth and HTTPS.

# 1. Install Tools and Set Variables

> **Why:** every later command reuses these variables, so the whole build can be re-run by changing four lines.

```bash
brew install awscli kubectl helm jq gettext cfn-lint   # gettext provides envsubst
aws sts get-caller-identity                                # confirm the right account
```

```bash
export AWS_REGION=us-east-1
export CLUSTER=ai-inference-gpu          # = CloudFormation stack name
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export MY_CIDR="$(curl -s https://checkip.amazonaws.com)/32"   # your public IP
cd eks-gpu-llm-inference
```

Project layout:

<div class="vdiag" role="img" aria-label="Project file tree of eks-gpu-llm-inference"><div class="vdiag-title">Project files</div><ul class="vtree"><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">eks-gpu-llm-inference/</span><span class="nt"></span></div><ul><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">cfn/</span><span class="nt">CloudFormation templates</span></div><ul><li class="file"><div class="row"><img src="assets/icons/cloudformation.svg" alt=""><span class="nm">eks-gpu-cluster.yaml</span><span class="nt">VPC + EKS + system and GPU node groups · stack <code>ai-inference-gpu</code></span></div></li><li class="file"><div class="row"><img src="assets/icons/cloudformation.svg" alt=""><span class="nm">eks-addons-iam.yaml</span><span class="nt">LB Controller IAM via Pod Identity · stack <code>ai-inference-gpu-addons-iam</code></span></div></li><li class="file"><div class="row"><img src="assets/icons/ui-file.svg" alt=""><span class="nm">README.md</span><span class="nt"></span></div></li></ul></li><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">chat-app/</span><span class="nt">AI app tier (FastAPI → LLM), runs on CPU nodes</span></div><ul><li class="file"><div class="row"><img src="assets/icons/ui-file-code.svg" alt=""><span class="nm">main.py</span><span class="nt"></span></div></li><li class="file"><div class="row"><img src="assets/icons/ui-file.svg" alt=""><span class="nm">requirements.txt</span><span class="nt"></span></div></li><li class="file"><div class="row"><img src="assets/icons/ui-box.svg" alt=""><span class="nm">Dockerfile</span><span class="nt"></span></div></li></ul></li><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">k8s/</span><span class="nt">Kubernetes manifests</span></div><ul><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">gpu/</span><span class="nt"></span></div><ul><li class="file"><div class="row"><img src="assets/icons/vllm.png" alt=""><span class="nm">01-llm-vllm.yaml</span><span class="nt">vLLM + Qwen2.5-0.5B, 2 replicas on GPUs, ClusterIP <code>llm:8000</code></span></div></li><li class="file"><div class="row"><img src="assets/icons/k8s-deploy.svg" alt=""><span class="nm">02-chat-app.yaml</span><span class="nt">chat-api (2 replicas), ClusterIP <code>chat-api:80</code>, PDB</span></div></li></ul></li><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">gateway/</span><span class="nt"></span></div><ul><li class="file"><div class="row"><img src="assets/icons/envoy.svg" alt=""><span class="nm">01-gateways.yaml</span><span class="nt">GatewayClass, EnvoyProxy (NLB / ClusterIP), public-gw, llm-gw</span></div></li><li class="file"><div class="row"><img src="assets/icons/envoy.svg" alt=""><span class="nm">02-routes.yaml</span><span class="nt">HTTPRoutes + BackendTrafficPolicies</span></div></li></ul></li></ul></li><li class="dir"><div class="row"><img src="assets/icons/ui-folder.svg" alt=""><span class="nm">scripts/</span><span class="nt"></span></div><ul><li class="file"><div class="row"><img src="assets/icons/ui-terminal.svg" alt=""><span class="nm">bypass-url.sh</span><span class="nt">local test URL (127.0.0.1:8080) without the NLB</span></div></li></ul></li></ul></li></ul></div>

# 2. Create the EKS GPU Cluster (CloudFormation)

> **Why:** Kubernetes gives you self-healing replicas, rolling updates, Services and autoscaling. EKS runs the control plane for you across multiple AZs. Defining the cluster in **CloudFormation** makes the whole foundation (network, IAM, cluster, nodes) one versioned file that can be created, updated and deleted as a unit, which is far easier to repeat than a sequence of console clicks.

## What the template creates

[`cfn/eks-gpu-cluster.yaml`](eks-gpu-llm-inference/cfn/eks-gpu-cluster.yaml) creates **35 resources**:

| Group | Resources | Why |
| --- | --- | --- |
| **Network (20)** | VPC `10.0.0.0/16` · 3 public `/20` subnets · 3 private `/19` subnets · internet gateway · 1 NAT gateway + Elastic IP · route tables | Load balancers live in public subnets, nodes and Pods in private ones. Subnets are tagged `kubernetes.io/role/elb` / `internal-elb` so the Load Balancer Controller knows where to place NLBs/ALBs |
| **Security (4)** | Cluster IAM role · node IAM role (ECR read, CNI, SSM) · KMS key · IAM OIDC provider | Least-privilege roles and encrypted Kubernetes Secrets. Controllers get their own IAM role through Pod Identity (Step 5) |
| **EKS (6)** | Control plane (API public **only from your IP**, also private) · log group (api/audit/authenticator, 30 days) · add-ons `vpc-cni`, `kube-proxy`, `coredns`, `eks-pod-identity-agent` | Managed Kubernetes plus the networking and DNS every cluster needs |
| **Nodes (4)** | System node group 2 × m6i.large · GPU node group 1 × g5.xlarge (AL2023 NVIDIA AMI) · 2 launch templates (IMDSv2, encrypted gp3) | System nodes run add-ons and controllers. GPU nodes are labelled `workload=gpu` and **tainted** `nvidia.com/gpu=true:NoSchedule`, so only GPU workloads land on the expensive nodes |

<div class="vdiag" role="img" aria-label="Internet to internet gateway to public subnets with load balancers and NAT, then private subnets with system nodes and a tainted GPU node"><div class="vdiag-title">Network layout</div><div class="vflow"><div class="vnode"><img src="assets/icons/ui-globe.svg" alt=""><b>Internet</b></div><div class="varrow"><span class="a">⇄</span></div><div class="vnode"><img src="assets/icons/igw.svg" alt=""><b>Internet gateway</b></div><div class="varrow"><span class="a">⇄</span></div><div class="vnode"><img src="assets/icons/grp-public-subnet.svg" alt=""><b>Public subnets</b><span>NLB / ALB · NAT gateway</span></div><div class="varrow"><small>outbound via NAT</small><span class="a">→</span></div><div class="vnode"><img src="assets/icons/grp-private-subnet.svg" alt=""><b>Private subnets</b><ul><li>System nodes · m6i.large × 2</li><li>GPU node · g5.xlarge × 1, tainted</li></ul></div></div></div>

## Pre-checks

> **Why:** a GPU stack most often fails on **quota** (G-instance vCPUs) or **capacity** (the GPU type isn't offered in one of the AZs). Checking first avoids a 20-minute create that rolls back.

```bash
aws sts get-caller-identity                                    # right account?
aws service-quotas get-service-quota --service-code ec2 --quota-code L-DB2E81BA \
  --region $AWS_REGION --query Quota.Value                     # "Running On-Demand G and VT" vCPUs
aws ec2 describe-instance-type-offerings --location-type availability-zone \
  --filters Name=instance-type,Values=g5.xlarge --region $AWS_REGION \
  --query "InstanceTypeOfferings[].Location"                   # the template uses the first 3 AZs
cfn-lint cfn/eks-gpu-cluster.yaml                              # template syntax/schema
```

Results for this build: account `111122223333`, G/VT quota **768 vCPUs** (g5.xlarge needs 4), g5.xlarge offered in us-east-1a/b/c (the three AZs used), cfn-lint clean.

## Create the stack

```bash
aws cloudformation create-stack --stack-name $CLUSTER --region $AWS_REGION \
  --template-body file://cfn/eks-gpu-cluster.yaml \
  --capabilities CAPABILITY_IAM \
  --parameters ParameterKey=ApiAccessCidr,ParameterValue=$MY_CIDR \
               ParameterKey=GpuInstanceType,ParameterValue=g5.xlarge \
  --tags Key=project,Value=ai-inference-lb

aws cloudformation wait stack-create-complete --stack-name $CLUSTER --region $AWS_REGION   # ~25-30 min
```

If it fails, list only the failure events and fix the first real error (not the "Resource creation cancelled" cascades):

```bash
aws cloudformation describe-events --stack-name $CLUSTER --region $AWS_REGION --filters FailedEvents=true
```

Result: `CREATE_COMPLETE`, 35/35 resources.

## Connect kubectl

> **Why:** `update-kubeconfig` writes the cluster endpoint and an `aws eks get-token` login into `~/.kube/config`. Because the stack was created with `BootstrapClusterCreatorAdminPermissions`, the IAM identity that created it is already cluster admin.

```bash
aws eks update-kubeconfig --name $CLUSTER --region $AWS_REGION
kubectl get nodes -L workload,node.kubernetes.io/instance-type,topology.kubernetes.io/zone
```

```text
NAME                           STATUS   VERSION               WORKLOAD   INSTANCE-TYPE   ZONE
ip-10-0-158-243.ec2.internal   Ready    v1.37.1-eks-6e7947a   system     m6i.large       us-east-1c
ip-10-0-82-88.ec2.internal     Ready    v1.37.1-eks-6e7947a   system     m6i.large       us-east-1a
ip-10-0-92-178.ec2.internal    Ready    v1.37.1-eks-6e7947a   gpu        g5.xlarge       us-east-1a
```

## Enable GPUs: NVIDIA device plugin

> **Why:** the AL2023 NVIDIA AMI already has the NVIDIA **driver** and **container toolkit**, so Linux on the node can use the GPU, but **Kubernetes can't see it**. The scheduler only knows resources a node *advertises* (CPU, memory, Pods). The device plugin advertises `nvidia.com/gpu: 1` to the kubelet and, when a Pod requesting a GPU starts, hands it the GPU device and driver libraries. Without it, a Pod asking for `nvidia.com/gpu: 1` stays `Pending` with "Insufficient nvidia.com/gpu". It also gives each GPU to **one Pod at a time**.

<div class="vdiag" role="img" aria-label="GPU node layers: A10G GPU hardware, NVIDIA driver from the AMI, device plugin that advertises the GPU; then the scheduler places GPU Pods"><div class="vdiag-title">Inside a GPU node</div><div class="vstack"><div class="vstack-head"><img src="assets/icons/ec2-instance.svg" alt="">g5.xlarge node</div><div class="vlayer"><img src="assets/icons/ui-gpu.svg" alt=""><b>NVIDIA A10G GPU</b><span>Hardware</span></div><div class="vlayer"><img src="assets/icons/ui-layers.svg" alt=""><b>NVIDIA driver + toolkit</b><span>From the AMI: Linux can use the GPU</span></div><div class="vlayer hl"><img src="assets/icons/k8s-ds.svg" alt=""><b>NVIDIA device plugin Pod</b><span>Tells Kubernetes "this node has <code>nvidia.com/gpu: 1</code>"</span></div></div><div class="vdown">↓</div><div class="vresult"><img src="assets/icons/k8s-sched.svg" alt=""><span>The <strong>scheduler</strong> places Pods that request <code>resources.limits.nvidia.com/gpu: 1</code> on this node</span></div></div>

**Where it's installed:** `helm` runs on your laptop but only sends instructions to the cluster API. The plugin runs **in the cluster** as Helm release `nvdp` in namespace `nvidia-device-plugin`, as a **DaemonSet** (one Pod per matching node). It targets nodes labelled `nvidia.com/gpu.present=true` and tolerates the `nvidia.com/gpu` taint, so it runs **only on the GPU node**, not on the system nodes.

```bash
helm repo add nvdp https://nvidia.github.io/k8s-device-plugin && helm repo update nvdp
helm upgrade --install nvdp nvdp/nvidia-device-plugin -n nvidia-device-plugin --create-namespace --wait
kubectl -n nvidia-device-plugin get pods -o wide              # 1 Pod, on the GPU node
kubectl get nodes -l workload=gpu \
  -o custom-columns=NODE:.metadata.name,GPU:.status.allocatable.'nvidia\.com/gpu'   # GPU = 1
```

Result: plugin v0.20.1 running on `ip-10-0-92-178`; the node advertises `nvidia.com/gpu = 1` within a few seconds.

> **Note:** Bottlerocket NVIDIA AMIs (`GpuAmiType=BOTTLEROCKET_x86_64_NVIDIA`) include the device plugin, so this step is only for AL2023.

## Prove it: GPU test Pod

> **Why:** this checks the whole chain at once: GPU hardware → driver → device plugin → scheduler → container. The Pod needs a **toleration** (GPU nodes are tainted), a **nodeSelector** and a **GPU limit**.

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: gpu-test}
spec:
  restartPolicy: Never
  nodeSelector: {workload: gpu}
  tolerations: [{key: nvidia.com/gpu, operator: Exists, effect: NoSchedule}]
  containers:
    - name: cuda
      image: nvidia/cuda:12.4.1-base-ubuntu22.04
      command: ["nvidia-smi"]
      resources: {limits: {nvidia.com/gpu: 1}}
EOF
kubectl get pod gpu-test -o wide        # Succeeded, on the GPU node
kubectl logs gpu-test
kubectl delete pod gpu-test
```

Result (phase `Succeeded` on `ip-10-0-92-178`):

```text
| NVIDIA-SMI 580.178.04             Driver Version: 580.178.04     CUDA Version: 13.0     |
|   0  NVIDIA A10G                    On  |   00000000:00:1E.0 Off |                    0 |
|  0%   22C    P8             10W /  300W |       0MiB /  23028MiB |      0%      Default |
```

"CUDA Version 13.0" is the **maximum** CUDA the driver supports, so CUDA 12.x images and PyTorch builds run fine.

> **Tip:** any workload that should use the GPU needs three things in its Pod spec: `nodeSelector: {workload: gpu}`, the `nvidia.com/gpu` toleration, and `resources.limits: {nvidia.com/gpu: 1}`. Step 3 does exactly this for the LLM.

# 3. Deploy the LLM on the GPU (vLLM)

> **Why:** the GPU only becomes useful once a **model server** loads a model into GPU memory and serves requests. **vLLM** is the standard open-source LLM server: it exposes an **OpenAI-compatible API**, uses **continuous batching** (many requests share each GPU step) and **PagedAttention** (efficient KV cache memory). Using its prebuilt image means there's nothing to build for the GPU tier.

**Decisions for this build:** model **Qwen2.5-0.5B-Instruct** (open licence, no Hugging Face token, ~1 GB, so it loads fast while you learn), server **vLLM `v0.32.0`** (pinned release, never `latest`).

## Namespace and API key

> **Why:** the `ai` namespace groups the workload. vLLM's built-in `--api-key` (set through the `VLLM_API_KEY` env var) means only Pods that hold the key can use the GPU. The key lives in a Kubernetes **Secret**, never in a manifest or your shell history.

```bash
kubectl create namespace ai
kubectl -n ai create secret generic llm-api-key --from-literal=key="$(openssl rand -hex 32)"
```

## The vLLM Deployment

[`k8s/gpu/01-llm-vllm.yaml`](eks-gpu-llm-inference/k8s/gpu/01-llm-vllm.yaml), with the reason for each setting:

| Setting | Value | Why |
| --- | --- | --- |
| `nodeSelector` + `tolerations` | `workload: gpu`, tolerate `nvidia.com/gpu` | Land on the tainted GPU node, and only there |
| `resources.limits` | `nvidia.com/gpu: 1`, memory 13Gi | One whole GPU, exclusive to this Pod (via the device plugin) |
| `strategy` | `Recreate` | A rolling update would need a second GPU to start the new Pod first |
| `--max-model-len` | 4096 | Maximum prompt + answer tokens per request; bounds KV cache use |
| `--gpu-memory-utilization` | 0.85 | vLLM may use 85% of GPU memory for weights + KV cache |
| `startupProbe` `/health` | up to 10 min | The first start downloads weights and loads them onto the GPU |
| `readinessProbe` / `livenessProbe` | `/health` | No traffic until loaded; restart if hung |
| `/models` volume | `emptyDir` 20Gi | Hugging Face download cache (re-downloads if the Pod moves; use S3/EFS/FSx to persist) |
| `/dev/shm` volume | `emptyDir` in memory, 2Gi | Shared memory PyTorch/NCCL need |
| Service `llm` | **ClusterIP** :8000 | Internal only: `llm.ai.svc.cluster.local:8000` |

```bash
kubectl apply -f k8s/gpu/01-llm-vllm.yaml
kubectl -n ai get pods -o wide -w                 # Pulling (≈5 min, 9.2 GB image) → Running → 1/1 Ready
kubectl -n ai logs deploy/llm | grep -E 'KV cache|Maximum concurrency|Starting vLLM'
```

Result: image pull took about **5 minutes** and model load about **80 seconds**. Key lines from the vLLM log:

```text
Available KV cache memory: 17.18 GiB
GPU KV cache size: 1,501,024 tokens, Maximum concurrency for 4,096 tokens per request: 366.46x
init engine (profile, create kv cache, warmup model) took 33.11 s
Starting vLLM server on http://0.0.0.0:8000
```

> **Why so much KV cache?** The weights are only ~1.2 GB, so most of the 24 GB A10G goes to the **KV cache**, the per-request attention memory. More KV cache means more requests in flight at once. With bigger models the weights take most of the memory and concurrency drops.

## Container image vs model weights

A model Pod needs **two separate things**, and only one of them is the model:

| | **Container image** | **Model weights** |
| --- | --- | --- |
| In your setup | `vllm/vllm-openai:v0.32.0` (9.2 GB) | `Qwen/Qwen2.5-0.5B-Instruct` (~1 GB) |
| What it is | **Software:** the vLLM server, Python, PyTorch, CUDA libraries, GPU kernels | **The model itself:** billions of learned numbers (parameters) stored in `.safetensors` files |
| Does it "know" anything? | No. It's the engine that runs a model | Yes. This is what produces the answers |
| Where it comes from | Docker Hub (a container registry) | Hugging Face Hub (a model registry) |
| When it arrives | **Image pull**, before the container starts | **Download** by vLLM after the container starts |
| Related improvements | ECR cache, faster disk, pre-pull, SOCI | S3 + Run:ai streamer, NVMe, Mountpoint, FSx, EFS |

<div class="vdiag" role="img" aria-label="Pod starts, pulls the vLLM container image, downloads the model weights, loads them into GPU memory and serves the API"><div class="vdiag-title">What happens when the vLLM Pod starts</div><div class="vflow"><div class="vnode"><img src="assets/icons/k8s-pod.svg" alt=""><b>Pod starts</b></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><span class="num">1</span><img src="assets/icons/ui-box.svg" alt=""><b>Pull the container image</b><span><code>vllm/vllm-openai</code><br>software, no model inside</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><span class="num">2</span><img src="assets/icons/ui-download.svg" alt=""><b>Download the weights</b><span><code>Qwen2.5-0.5B-Instruct</code><br>the model</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode hl"><img src="assets/icons/vllm.png" alt=""><b>Load into GPU memory</b><span>then serve <code>/v1/chat/completions</code></span></div></div></div>

**Measured in this build:** the container image took about **5 minutes** to pull. vLLM then took about **80 seconds** to download the weights, load them into GPU memory and warm up (engine init 33 s, including 15.5 s of compilation). That's about **6.5 minutes from Pod creation to Ready**.

> **Note:** today vLLM *downloads* the weights to disk and then loads them. *Streaming* them straight into GPU memory needs the Run:ai Model Streamer loading from S3 (`--load-format runai_streamer`). The image pull dominates here; with a 7B+ model, the weights download would take longer than the image.

## Test the LLM directly from inside EKS

> **Why:** test the GPU layer on its own before adding the app. A temporary curl Pod in the cluster calls the ClusterIP Service, with no load balancer involved.

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: llm-test, namespace: ai}
spec:
  restartPolicy: Never
  nodeSelector: {workload: system}
  containers:
    - name: curl
      image: curlimages/curl:8.11.1
      env: [{name: KEY, valueFrom: {secretKeyRef: {name: llm-api-key, key: key}}}]
      command: ["sh", "-c"]
      args:
        - |
          U=http://llm.ai.svc.cluster.local:8000
          curl -s -o /dev/null -w "no key: HTTP %{http_code}\n" $U/v1/models
          curl -s -H "Authorization: Bearer $KEY" $U/v1/models; echo
          curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' $U/v1/chat/completions \
            -d '{"model":"qwen2.5-0.5b-instruct","max_tokens":80,"messages":[{"role":"user","content":"In two sentences, what does a GPU do for LLM inference?"}]}'
EOF
kubectl -n ai logs -f llm-test
kubectl -n ai delete pod llm-test
```

```text
no key: HTTP 401
{"object":"list","data":[{"id":"qwen2.5-0.5b-instruct","object":"model","owned_by":"vllm","root":"Qwen/Qwen2.5-0.5B-Instruct","max_model_len":4096, ...}]}
{"id":"chatcmpl-93c1b154df30493b","object":"chat.completion","model":"qwen2.5-0.5b-instruct",
 "choices":[{"index":0,"message":{"role":"assistant","content":"A GPU is essential for accelerating large language models (LLMs) by providing immense computational power and parallel processing capabilities that significantly speed up the training and inference stages of these models, enabling them to handle larger datasets and more complex tasks at a faster rate compared to traditional CPU-based models."},"finish_reason":"stop"}],
 "system_fingerprint":"vllm-0.32.0-f8eab352",
 "usage":{"prompt_tokens":43,"completion_tokens":57,"total_tokens":100}}
```

| Check | Result | Meaning |
| --- | --- | --- |
| No key | **HTTP 401** | vLLM rejects any call without the `VLLM_API_KEY` Bearer token, even from inside the cluster. |
| `GET /v1/models` with key | `qwen2.5-0.5b-instruct`, with root `Qwen/Qwen2.5-0.5B-Instruct` and `max_model_len` 4096 | The served name, the underlying model and the context limit match the Deployment's settings. |
| `POST /v1/chat/completions` | `finish_reason: stop`; 43 prompt + 57 output = 100 tokens; `vllm-0.32.0` | It's the OpenAI-compatible API, and the model ended its answer on its own instead of being cut off at `max_tokens` 80. |

The answer was fluent but slightly inaccurate, which is typical of a 0.5B model. Swap in Qwen2.5-1.5B/7B for better quality.

# 4. Deploy the AI App and Test from Inside EKS

> **Why a separate app tier:** the LLM server only generates tokens. The **app** owns everything around it: input validation, the system prompt, response shape, timeouts, a concurrency limit, and holding the LLM key so callers never see it. It runs on the cheap **CPU** system nodes (the GPU node is reserved for the model), scales independently, and can later point at a bigger model or Amazon Bedrock by changing one URL. The load balancers in later steps will front **this app**, never the GPU directly.

<div class="vdiag" role="img" aria-label="Test Pod to chat-api Service to chat-api Pods, then over the OpenAI API to the llm Service and the vLLM Pod on the GPU"><div class="vdiag-title">Test path inside the cluster</div><div class="vflow"><div class="vnode"><img src="assets/icons/k8s-pod.svg" alt=""><b>test Pod</b><span>curl</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><img src="assets/icons/k8s-svc.svg" alt=""><b>chat-api</b><span>Service</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><img src="assets/icons/k8s-pod.svg" alt=""><b>chat-api Pods</b><span>CPU · 2 AZs</span></div><div class="varrow"><small>OpenAI API</small><span class="a">→</span></div><div class="vnode"><img src="assets/icons/k8s-svc.svg" alt=""><b>llm</b><span>Service</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode hl"><img src="assets/icons/vllm.png" alt=""><b>vLLM Pod</b><span>GPU</span></div></div></div>

## The app

[`chat-app/main.py`](eks-gpu-llm-inference/chat-app/main.py), FastAPI plus the official `openai` client pointed at `http://llm.ai.svc.cluster.local:8000/v1`:

| Endpoint | Behaviour |
| --- | --- |
| `POST /v1/ask` | `{"question", "max_tokens"≤1024, "temperature"}` → adds the system prompt, calls the LLM, returns `answer`, token counts, `latency_ms`, `tokens_per_s`, `served_by_app_pod` |
| `GET /healthz` | Liveness: the app process is up (does **not** depend on the LLM) |
| `GET /readyz` | Readiness: the LLM answers `/v1/models` and serves the expected model |
| Backpressure | More than `MAX_CONCURRENCY` (32) in flight → **503 + Retry-After** |
| Errors | LLM timeout → **504**, LLM error → **502** |

## Build and push the image to ECR

> **Why:** the cluster pulls images from a registry. ECR is private and in-Region; the node role can already read from it. The repository uses **immutable tags** (so `v1` can't be silently overwritten) and **scan on push**. `--platform linux/amd64` is required because the Mac is arm64 and the nodes are x86_64.

```bash
aws ecr create-repository --repository-name chat-api --region $AWS_REGION \
  --image-scanning-configuration scanOnPush=true --image-tag-mutability IMMUTABLE
export APP_IMAGE=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/chat-api:v1
aws ecr get-login-password --region $AWS_REGION | \
  docker login --username AWS --password-stdin $ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
docker buildx build --platform linux/amd64 -t $APP_IMAGE --push chat-app/
```

## Deploy the app

[`k8s/gpu/02-chat-app.yaml`](eks-gpu-llm-inference/k8s/gpu/02-chat-app.yaml):

| Setting | Why |
| --- | --- |
| `replicas: 2` + topology spread by hostname | One replica per system node/AZ, so it survives a Pod or node loss |
| `nodeSelector: {workload: system}` | CPU nodes only; never takes GPU capacity |
| `LLM_BASE_URL=http://llm.ai.svc.cluster.local:8000/v1` | Reaches the LLM by Service DNS, not Pod IP |
| `LLM_API_KEY` from Secret `llm-api-key` | The app holds the key; callers don't |
| `readinessProbe /readyz` | The app is ready only when the LLM is |
| requests 100m CPU / 128Mi | The app is light; the GPU does the heavy work |
| non-root, read-only root FS, no capabilities, seccomp | Least privilege for the container |
| Service `chat-api` **ClusterIP** :80 · PDB `minAvailable: 1` | Internal only; node drains never remove both replicas |

```bash
envsubst '${APP_IMAGE}' < k8s/gpu/02-chat-app.yaml | kubectl apply -f -
kubectl -n ai get pods -o wide
```

Before the LLM finished loading, the app Pods were `Running` but **0/1 Ready**: `/healthz` 200, `/readyz` 503. Kubernetes kept them out of the Service until the model was up, then both turned **1/1 Ready**:

```text
chat-api-…-dqd8n   1/1  Running  ip-10-0-158-243 (system, us-east-1c)
chat-api-…-hz4nb   1/1  Running  ip-10-0-82-88   (system, us-east-1a)
llm-…-qzx4m        1/1  Running  ip-10-0-92-178  (gpu,    us-east-1a)
```

## Test end to end from inside EKS

> **Why:** proves the full chain: caller → app → LLM → GPU. The test Pod has **no API key**, like a real caller. A burst of concurrent requests shows vLLM batching on the GPU and the Service spreading load across app replicas.

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: app-test, namespace: ai}
spec:
  restartPolicy: Never
  nodeSelector: {workload: system}
  containers:
    - name: curl
      image: curlimages/curl:8.11.1
      command: ["sh", "-c"]
      args:
        - |
          A=http://chat-api.ai.svc.cluster.local
          curl -s -X POST $A/v1/ask -H 'Content-Type: application/json' \
            -d '{"question":"Why use Kubernetes to run LLM inference on GPUs?","max_tokens":120}'; echo
          for i in $(seq 1 40); do curl -s -o /tmp/r$i -X POST $A/v1/ask -H 'Content-Type: application/json' \
            -d '{"question":"Say hi.","max_tokens":16}' & done; wait
          cat /tmp/r* | grep -o '"served_by_app_pod":"[^"]*"' | sort | uniq -c
EOF
kubectl -n ai logs -f app-test
kubectl -n ai delete pod app-test
kubectl -n ai exec deploy/llm -- nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv
```

Results:

| Test | Result |
| --- | --- |
| Single question (120 tokens) | 200 OK, **415 ms**, **289 tokens/s**, `finish_reason: length` (hit `max_tokens`) |
| 20 concurrent | All **200**, each 0.32–0.41 s, ≈1 s wall clock total |
| 40 concurrent | Split **15 / 25** across the two app replicas; per-request speed 83–190 tokens/s |
| GPU memory (`nvidia-smi` in the vLLM Pod) | **19.6 GB / 23 GB** used: weights + pre-allocated KV cache |

### Why each request got slower, but the GPU did more work

A model writes its answer **one token at a time**. For every token, the GPU has to read the model's weights from its memory, and that read is most of the cost of a step. What it computes along the way is cheap by comparison.

* **One request:** each read of the weights produces **1 token**. That's the 289 tokens/s above.
* **Many requests:** vLLM uses **continuous batching**: every active request joins the same step. One read of the weights now produces **1 token for each of them**, for example 40 tokens in one step instead of 1.
* **The catch:** a bigger batch makes each step a bit slower, because the GPU also reads every request's KV cache and does more math. So **each request** gets its tokens a little later: 83–190 tokens/s instead of 289.

> **What is continuous batching?** An LLM inference optimization where new requests are added to a running batch as soon as existing requests complete, instead of waiting for the entire batch to finish. This keeps GPU utilization high, increases throughput and reduces idle compute time. It's widely used in inference engines such as vLLM.

| | 1 request | 40 at once |
| --- | --- | --- |
| Tokens per GPU step | 1 | up to 40 |
| Speed **one user** sees | 289 tokens/s | 83–190 tokens/s |
| Total work the **GPU** does | 289 tokens/s | far more: even 40 × 83 ≈ 3,300 tokens/s if all overlap |

Think of a bus instead of a taxi: each passenger's trip takes a little longer, but the bus moves many more people. The load test in [Step 13](#13-load-testing) confirms it: going from 1 to 64 concurrent requests gave **32× the total tokens/s** while typical (p50) latency rose only from 0.65 s to 1.05 s.

This is the core trade-off of LLM serving: **fast answers for each user vs. more work per GPU** (lower cost per token). You choose the balance with a concurrency limit, such as `MAX_CONCURRENCY` in chat-api: as high as your latency target allows.

# 5. Install the AWS Load Balancer Controller

> **Why:** Envoy Gateway exposes its public Envoy Pods with a Kubernetes `Service` of `type: LoadBalancer`. Without this controller, EKS's built-in cloud provider would create a basic load balancer that targets nodes. The **AWS Load Balancer Controller** creates an **NLB that targets Envoy Pod IPs directly** and turns `loadBalancerSourceRanges` into **security-group rules** (your IP only).

## EKS Pod Identity

> **Why Pod Identity:** the role trusts `pods.eks.amazonaws.com` and is linked to a service account by an `AWS::EKS::PodIdentityAssociation`. There's no OIDC issuer URL in the trust policy and no service-account annotation, so it all fits in one template. The `eks-pod-identity-agent` add-on (from Step 2) injects the credentials.

[`cfn/eks-addons-iam.yaml`](eks-gpu-llm-inference/cfn/eks-addons-iam.yaml), stack `ai-inference-gpu-addons-iam`:

| Resource | Purpose |
| --- | --- |
| `AWS::IAM::ManagedPolicy` | The controller's permissions, **pinned to the v3.6.2 release** (`docs/install/iam_policy.json`) |
| `AWS::IAM::Role` | Trusted only by `pods.eks.amazonaws.com`, with conditions `aws:SourceAccount` = this account and `aws:SourceArn` = this cluster |
| `AWS::EKS::PodIdentityAssociation` | Binds the role to `kube-system/aws-load-balancer-controller` |

```bash
cfn-lint cfn/eks-addons-iam.yaml
aws cloudformation create-stack --stack-name $CLUSTER-addons-iam --region $AWS_REGION \
  --template-body file://cfn/eks-addons-iam.yaml --capabilities CAPABILITY_IAM \
  --tags Key=project,Value=ai-inference-lb
aws cloudformation wait stack-create-complete --stack-name $CLUSTER-addons-iam --region $AWS_REGION
```

Result: `CREATE_COMPLETE` (about 40 s).

## Install the controller

```bash
VPC_ID=$(aws cloudformation describe-stacks --stack-name $CLUSTER --region $AWS_REGION \
  --query "Stacks[0].Outputs[?OutputKey=='VpcId'].OutputValue" --output text)
helm repo add eks https://aws.github.io/eks-charts && helm repo update eks
helm upgrade --install aws-load-balancer-controller eks/aws-load-balancer-controller --version 3.6.2 \
  -n kube-system --set clusterName=$CLUSTER --set region=$AWS_REGION --set vpcId=$VPC_ID \
  --set serviceAccount.create=true --set serviceAccount.name=aws-load-balancer-controller \
  --set nodeSelector.workload=system --wait
kubectl -n kube-system get deploy aws-load-balancer-controller
kubectl -n kube-system get pod -l app.kubernetes.io/name=aws-load-balancer-controller \
  -o jsonpath='{.items[0].spec.containers[0].env[*].name}' | tr ' ' '\n' | grep AWS_CONTAINER
```

Result: **v3.6.2, 2/2 Ready** (one per system node). The Pod has `AWS_CONTAINER_CREDENTIALS_FULL_URI` injected, which means Pod Identity is working, and the logs show no errors.

# 6. Install Envoy Gateway (Gateway API)

> **Why Gateway API instead of Ingress:** the Ingress API is still GA but **feature-frozen**, and the popular **ingress-nginx controller was retired** (announced November 2025). **Gateway API** is the successor:
>
> * **Role-oriented:** the platform team owns `GatewayClass` and `Gateway` (infrastructure); app teams own `HTTPRoute` (routing), each in their own namespace.
> * **Portable and expressive:** weights, header matches, timeouts and retries are in the standard spec, not vendor annotations.
> * **One API, many implementations:** Envoy Gateway, AWS LB Controller, Istio, NGINX Gateway Fabric and others.
>
> **Why Envoy Gateway:** it runs real **Envoy** proxies in the cluster, so you get L7 controls a managed LB doesn't offer: least-request balancing to model Pods, outlier ejection, circuit breaking and local rate limits.

```bash
helm upgrade --install eg oci://docker.io/envoyproxy/gateway-helm --version v1.10.0 \
  -n envoy-gateway-system --create-namespace --wait
kubectl -n envoy-gateway-system get pods
kubectl get crd gateways.gateway.networking.k8s.io \
  -o jsonpath='{.metadata.annotations.gateway\.networking\.k8s\.io/bundle-version}'
```

Result: the controller is running. The chart installed the **Gateway API v1.6.1** CRDs (experimental channel: `Gateway`, `HTTPRoute`, `GRPCRoute`, `TCPRoute`, `TLSRoute`, `UDPRoute`, `ListenerSet`, `ReferenceGrant`, `BackendTLSPolicy`).

> **Why v1.6.1 and not the newest Gateway API (v1.7.0):** Envoy Gateway v1.10.0 is **built against v1.6.1** (its `go.mod`). Installing the CRDs its own chart bundles avoids version skew.

> **Why not LLM-aware routing:** routers that pick a replica by queue depth and KV cache exist (the Gateway API **Inference Extension** with `InferencePool`, and **llm-d**). This build uses Envoy's stable **least-request** balancing instead; see [Next Steps](#next-steps).

# 7. Create the Gateways (NLB + internal)

> **Why two Gateways:** `public-gw` is the only thing exposed (behind the NLB). `llm-gw` is **internal (ClusterIP)**: chat-api uses it to reach vLLM, so LLM-aware balancing applies, while the LLM stays unreachable from outside.

[`k8s/gateway/01-gateways.yaml`](eks-gpu-llm-inference/k8s/gateway/01-gateways.yaml):

| Object | Setting | Why |
| --- | --- | --- |
| `GatewayClass envoy` | `controllerName: gateway.envoyproxy.io/gatewayclass-controller` | Envoy Gateway implements Gateways of this class |
| `EnvoyProxy public-proxy` | 2 replicas on system nodes; Service `public-gw`, `type: LoadBalancer`, `loadBalancerClass: service.k8s.aws/nlb`, `nlb-target-type: ip`, `internet-facing`, cross-zone | The AWS LB Controller creates an NLB targeting Envoy Pod IPs |
| | `loadBalancerSourceRanges: [MY_CIDR]` | Becomes the NLB security group: **only your IP** |
| `EnvoyProxy internal-proxy` | 2 replicas; Service `llm-gw`, `type: ClusterIP` | Never reachable from outside the cluster |
| `Gateway public-gw` / `llm-gw` | Namespace `gateway`, HTTP :80, `allowedRoutes` = namespace `ai` only | Platform-owned; only the `ai` team can attach routes |

```bash
envsubst '${MY_CIDR}' < k8s/gateway/01-gateways.yaml | kubectl apply -f -
kubectl -n gateway get gateway
kubectl -n envoy-gateway-system get svc public-gw llm-gw
```

```text
NAME        CLASS   ADDRESS                                                                         PROGRAMMED
llm-gw      envoy   172.20.116.248                                                                  True
public-gw   envoy   k8s-envoygat-publicgw-xxxxxxxxxx.elb.us-east-1.amazonaws.com   True
```

Verified on the AWS side: NLB `internet-facing`, `active`, in the 3 **public** subnets. Security group inbound **TCP 80 from 203.0.113.10/32 only**. Target group = 2 Envoy **Pod IPs** on port 10080, both `healthy`. Client-IP preservation off.

# 8. Add a Second GPU and vLLM Replica

> **Why:** load balancing across model servers needs more than one. Each vLLM replica requests one whole GPU (`nvidia.com/gpu: 1`), so 2 replicas need 2 GPU nodes. The node group is changed **through CloudFormation**, so the stack stays the source of truth.

```bash
aws cloudformation update-stack --stack-name $CLUSTER --region $AWS_REGION \
  --use-previous-template --capabilities CAPABILITY_IAM \
  --parameters ParameterKey=GpuDesiredSize,ParameterValue=2 \
    ParameterKey=ApiAccessCidr,UsePreviousValue=true ParameterKey=GpuInstanceType,UsePreviousValue=true   # + every other parameter as UsePreviousValue
# k8s/gpu/01-llm-vllm.yaml: replicas: 2
kubectl apply -f k8s/gpu/01-llm-vllm.yaml
kubectl -n ai get pods -l app=llm -o wide
```

Result: the new GPU node joined in **us-east-1c**. The second vLLM Pod waited `Pending` until the device plugin advertised that node's GPU, then pulled the vLLM image on the new node (~10 minutes; see Step 3). Both replicas are `1/1 Ready`, one per GPU node (us-east-1a, us-east-1c).

# 9. Routes and Traffic Policies

> **Why:** `HTTPRoute`s are the **app team's** routing rules, attached to the platform's Gateways. Envoy Gateway's `BackendTrafficPolicy` adds the L7 resilience controls to each route.

[`k8s/gateway/02-routes.yaml`](eks-gpu-llm-inference/k8s/gateway/02-routes.yaml):

| Route / policy | Settings | Why |
| --- | --- | --- |
| `chat-route` → `public-gw` | `PathPrefix /v1/ask`, `Exact /healthz` → `chat-api:80`; `timeouts.request: 120s` | Only the app API is public. The raw LLM API is never routed |
| `chat-policy` | Local **rate limit 20 req/s** (per Envoy replica); **1 retry** on `connect-failure` or `503` (app busy) with backoff | Sheds floods before any GPU work; retries only what's safe |
| `llm-route` → `llm-gw` | `PathPrefix /v1` → `llm:8000`; `timeouts.request: 120s` | Envoy balances across vLLM **Pod IPs** directly (from EndpointSlices), not through kube-proxy |
| `llm-policy` | **`LeastRequest`** load balancing; passive health check (eject after **3 consecutive 5xx** for 30 s, max 50%); **circuit breaker** (256 connections, 128 pending, 256 parallel); 1 retry on `connect-failure`/`reset` | Sends each request to the GPU with fewest in-flight requests; isolates a failing replica; caps load on the GPUs |

Then point chat-api at the internal Envoy instead of the `llm` Service:

```yaml
# k8s/gpu/02-chat-app.yaml
- {name: LLM_BASE_URL, value: "http://llm-gw.envoy-gateway-system.svc.cluster.local/v1"}
```

```bash
kubectl apply -f k8s/gateway/02-routes.yaml
envsubst '${APP_IMAGE}' < k8s/gpu/02-chat-app.yaml | kubectl apply -f -
kubectl -n ai get httproute,backendtrafficpolicy
```

Result: both HTTPRoutes **Accepted** with refs resolved, both policies **Accepted**. The new chat-api Pods became Ready **through `llm-gw`** (their `/readyz` calls `/v1/models` via the internal Envoy).

> **Why the internal hop matters:** without `llm-gw`, chat-api → `llm` Service is **L4** (kube-proxy picks a Pod per connection, and HTTP keep-alive pins many requests to one GPU). With `llm-gw`, every **request** is balanced by in-flight load, which suits uneven LLM requests.

# 10. Test Inside the Cluster, and the Local Bypass URL

> **Why:** test the L7 path without the NLB, so any problem is isolated to the Envoy/app/LLM layers.

## From a Pod inside EKS

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Pod
metadata: {name: gw-test, namespace: ai}
spec:
  restartPolicy: Never
  nodeSelector: {workload: system}
  containers:
    - name: curl
      image: curlimages/curl:8.11.1
      command: ["sh", "-c"]
      args:
        - |
          G=http://public-gw.envoy-gateway-system.svc.cluster.local
          curl -s $G/healthz; echo
          curl -s -X POST $G/v1/ask -H 'Content-Type: application/json' -d '{"question":"In one sentence, what is Envoy proxy?","max_tokens":60}'; echo
          curl -s -o /dev/null -w "/v1/models: %{http_code}\n" $G/v1/models
          for i in $(seq 1 40); do curl -s -o /dev/null -w "%{http_code}\n" -X POST $G/v1/ask -H 'Content-Type: application/json' -d '{"question":"Say hello in five words.","max_tokens":24}' & done | sort | uniq -c
EOF
kubectl -n ai logs -f gw-test; kubectl -n ai delete pod gw-test
# requests per vLLM replica:
for p in $(kubectl -n ai get pods -l app=llm -o name); do echo "$p $(kubectl -n ai logs $p --since=5m | grep -c 'POST /v1/chat/completions')"; done
```

| Test | Result | Proves |
| --- | --- | --- |
| `/healthz` via public-gw | **200** | Envoy → chat-api routing |
| `/v1/ask` | **200**, 33 tokens in **148 ms** (223 tokens/s) | Full path to the GPU |
| `/v1/models`, `/v1/chat/completions` on public-gw | **404** | The raw LLM API isn't exposed |
| 40 concurrent `/v1/ask` | **35 × 200, 5 × 429** | The edge rate limit sheds excess before GPU work |
| 150 rapid `/healthz` | **52 × 200, 98 × 429** | Same, under a heavier burst |
| Requests per vLLM replica | **19 / 17** | Least-request spreads load across both GPUs |

## Local bypass URL (no load balancer)

> **Why:** a URL on your Mac for curl, browsers or scripts while the NLB path is being fixed. `kubectl port-forward` tunnels through the Kubernetes API to the **public-gw Envoy**, so the same routes and policies apply. It binds to **127.0.0.1 only**, so it's reachable from your machine and nowhere else.

```bash
scripts/bypass-url.sh            # leave running; PORT=9090 scripts/bypass-url.sh to change the port
```

In another terminal:

```bash
curl -s http://127.0.0.1:8080/healthz
curl -s -X POST http://127.0.0.1:8080/v1/ask -H 'Content-Type: application/json' \
  -d '{"question":"What does a Kubernetes Gateway do?","max_tokens":60}'
```

Result: `/healthz` **200**. `/v1/ask` **200**, 60 tokens in **204 ms** (294 tokens/s). `/v1/models` **404**. The listener is `kubectl 127.0.0.1:8080`.

> **Note:** port-forward pins **one** Envoy Pod, so the rate limit is 20 req/s total here (not 20 per replica), and there's no NLB in the path.

<div class="vdiag" role="img" aria-label="curl on your machine to 127.0.0.1:8080, kubectl port-forward to Envoy public-gw, chat-api, Envoy llm-gw and vLLM on the GPU"><div class="vdiag-title">Bypass URL path (no load balancer)</div><div class="vflow"><div class="vnode"><img src="assets/icons/ui-laptop.svg" alt=""><b>curl</b><span>your machine</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><img src="assets/icons/ui-terminal.svg" alt=""><b>127.0.0.1:8080</b><span>local only</span></div><div class="varrow"><small>kubectl port-forward</small><span class="a">→</span></div><div class="vnode"><img src="assets/icons/envoy.svg" alt=""><b>Envoy</b><span>public-gw</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><img src="assets/icons/k8s-pod.svg" alt=""><b>chat-api</b></div><div class="varrow"><span class="a">→</span></div><div class="vnode"><img src="assets/icons/envoy.svg" alt=""><b>Envoy</b><span>llm-gw</span></div><div class="varrow"><span class="a">→</span></div><div class="vnode hl"><img src="assets/icons/vllm.png" alt=""><b>vLLM</b><span>GPU</span></div></div></div>

# 11. External Test Through the NLB

```bash
NLB=$(kubectl -n gateway get gateway public-gw -o jsonpath='{.status.addresses[0].value}')
curl -s http://$NLB/healthz
curl -s -X POST http://$NLB/v1/ask -H 'Content-Type: application/json' -d '{"question":"hi"}'
```

**Status:** TCP connections from the laptop to all three NLB IPs **time out**.

| Checked | Finding |
| --- | --- |
| NLB | `active`, internet-facing, in public subnets (public-1/2/3) |
| Public subnet routing | `0.0.0.0/0 → internet gateway` |
| Network ACL | Inbound allow all |
| NLB security group | TCP 80 from **203.0.113.10/32** |
| Targets | 2 Envoy Pod IPs, **healthy** |
| Cluster security group | Allows the NLB backend SG on TCP 10080 |
| Client-IP preservation | Off |
| Laptop egress IP | 203.0.113.10 on both port 80 and 443 (checkip, ipify); route via `en0` |
| Laptop port 80 to other sites | Works (example.com, checkip, portquiz) |

# 12. Rate Limiting and Backpressure

> **Why:** GPU time is the expensive resource. Excess traffic must be refused **early and fast**, not queued until everything times out.

| | Rate limiting | Backpressure |
| --- | --- | --- |
| Question | How fast are requests **arriving**? | How busy am I **right now**? |
| Where | Envoy `public-gw` (edge) | `chat-api` (app) |
| Rule | 20 req/s per Envoy Pod (token bucket, `chat-policy`) | 32 requests in flight per Pod (`MAX_CONCURRENCY`) |
| Rejects with | **429** Too Many Requests | **503** + `Retry-After: 1` |
| Catches | Floods, abusive clients | Slow or expensive requests piling up |

Start a test Pod in the cluster:

```bash
kubectl -n ai run ratetest --image=curlimages/curl:8.11.1 --restart=Never \
  --overrides='{"spec":{"nodeSelector":{"workload":"system"}}}' --command -- sleep 3600
kubectl -n ai wait --for=condition=Ready pod/ratetest --timeout=60s
```

## Edge rate limit

100 concurrent requests through Envoy `public-gw`:

```bash
kubectl -n ai exec ratetest -- sh -c 'for i in $(seq 1 100); do curl -s -o /dev/null -w "%{http_code}\n" -X POST http://public-gw.envoy-gateway-system.svc.cluster.local/v1/ask -H "Content-Type: application/json" -d "{\"question\":\"Say hi.\",\"max_tokens\":8}" & done; wait' | sort | uniq -c
```

```text
  50 200
  50 429
```

2 Envoy Pods × 20 tokens/s ≈ 40, plus some refill during the burst, get through. The rest are rejected by Envoy and **never reach chat-api or the GPU**.

## App backpressure, and vLLM's queue

200 concurrent long requests **straight to chat-api** (skipping the edge limit), with vLLM sampled 1 s in:

```bash
IPS=$(kubectl -n ai get pods -l app=llm -o jsonpath='{.items[*].status.podIP}')
kubectl -n ai exec ratetest -- sh -c "for i in \$(seq 1 200); do curl -s -o /dev/null -w '%{http_code} %{time_total}\n' -X POST http://chat-api.ai.svc.cluster.local/v1/ask -H 'Content-Type: application/json' -d '{\"question\":\"Explain GPUs, CUDA, Kubernetes, and load balancing in detail.\",\"max_tokens\":400}' > /tmp/r\$i & done; sleep 1; for ip in $IPS; do echo \"vLLM \$ip: \$(curl -s http://\$ip:8000/metrics | grep -E '^vllm:num_requests_(running|waiting)\{' | sed 's/{.*}//' | tr '\n' ' ')\"; done; wait; cat /tmp/r* | awk '{print \$1}' | sort | uniq -c"
```

```text
vLLM 10.0.85.138:  vllm:num_requests_running 30.0  vllm:num_requests_waiting 0.0
vLLM 10.0.156.131: vllm:num_requests_running 30.0  vllm:num_requests_waiting 0.0
     64 200
    136 503
```

| Measure | Result |
| --- | --- |
| Accepted | **64** = 2 Pods × 32 slots, done in **1.06–2.25 s** |
| Rejected | **136 × 503**, all in **≤ 0.39 s** (no queueing) |
| vLLM | ~30 running per GPU, **0 waiting** |

> **Tip:** the GPUs still had headroom (0 waiting; the KV cache fits ~366 requests per A10G). The **app limit is the bottleneck**. Raise `MAX_CONCURRENCY` until `num_requests_waiting` starts to grow or p95 latency hits your target.

## What a rejected request looks like

```bash
kubectl -n ai exec ratetest -- sh -c 'for i in $(seq 1 200); do curl -s -o /dev/null -X POST http://chat-api.ai.svc.cluster.local/v1/ask -H "Content-Type: application/json" -d "{\"question\":\"Explain everything about GPUs.\",\"max_tokens\":400}" & done; sleep 0.5; curl -s -i -X POST http://chat-api.ai.svc.cluster.local/v1/ask -H "Content-Type: application/json" -d "{\"question\":\"hi\",\"max_tokens\":4}" | grep -iE "^HTTP|retry-after|detail"; wait'
kubectl -n ai delete pod ratetest
```

```text
HTTP/1.1 503 Service Unavailable
retry-after: 1
{"detail":"busy, retry shortly"}
```

`Retry-After` tells clients when to try again. `public-gw` also retries a 503 **once** with backoff (`chat-policy`). Retries are bounded, so they can't snowball into a retry storm.

# 13. Load Testing

> **Why:** find the **capacity knee**, the concurrency where adding users stops adding throughput and starts adding latency or errors. That number sizes replicas, `MAX_CONCURRENCY` and autoscaling targets.

**Before the test:** the GPU node group was scaled back from 0 to 2 (`GpuDesiredSize=2`). From scale-up to serving took **≈ 11–12 min**: ~5 min for the nodes to be `Ready`, then the image pull and model load from Step 3.

Ramp concurrency 1 → 64. Each of `C` workers sends 8 sequential requests (`max_tokens` 200) **straight to `chat-api`**, skipping `public-gw`, so the 20 req/s edge rate limit doesn't cap the test. This measures the app and GPUs, not the edge policy.

```bash
kubectl -n ai run loadtest --image=curlimages/curl:8.11.1 --restart=Never \
  --overrides='{"spec":{"nodeSelector":{"workload":"system"}}}' --command -- sleep 3600
kubectl -n ai wait --for=condition=Ready pod/loadtest --timeout=90s
kubectl -n ai exec loadtest -- sh -c '
A=http://chat-api.ai.svc.cluster.local
for C in 1 4 16 32 64; do
  t0=$(cut -d" " -f1 /proc/uptime)
  for w in $(seq 1 $C); do
    ( for n in $(seq 1 8); do
        curl -s -w " %{http_code} %{time_total}\n" -X POST $A/v1/ask -H "Content-Type: application/json" \
          -d "{\"question\":\"Explain how GPUs speed up LLM inference.\",\"max_tokens\":200}" \
        | sed -E "s/.*\"completion_tokens\":([0-9]+).*\} /\1 /; s/^\{.*\} /0 /"
      done ) > /tmp/c$C.w$w &
  done; wait
  t1=$(cut -d" " -f1 /proc/uptime)
  cat /tmp/c$C.w* | sort -k3 -n | awk -v C=$C -v T=$(awk "BEGIN{print $t1-$t0}") "
    {n++; tok+=\$1; if(\$2==200){ok++; lat[ok]=\$3} else if(\$2==503) busy++}
    END{printf \"C=%-3d req=%-4d 200=%-4d 503=%-3d wall=%5.1fs req/s=%5.1f tokens/s=%6.0f p50=%.2fs p95=%.2fs\n\",
        C,n,ok,busy,T,ok/T,tok/T,lat[int(ok*0.5)],lat[int(ok*0.95)]}"
done'
kubectl -n ai delete pod loadtest
```

| Concurrency | Requests | 200 | 503 | req/s | Output tokens/s | p50 | p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | 8 | 0 | 1.5 | 305 | 0.65 s | 0.66 s |
| 4 | 32 | 32 | 0 | 5.4 | 1,061 | 0.74 s | 0.75 s |
| 16 | 128 | 128 | 0 | 20.2 | 3,952 | 0.78 s | 0.80 s |
| 32 | 256 | 256 | 0 | 35.0 | 6,745 | 0.85 s | 1.01 s |
| 64 | 512 | 441 | **71** | 51.2 | **9,835** | 1.05 s | 1.16 s |

vLLM `request_success_total` afterwards: **433 / 432** across the two GPU replicas. Least-request routing split the load evenly.

What it shows:

- **Throughput scales almost linearly with batching.** 1 → 64 concurrent requests gives **32× the tokens/s** (305 → 9,835), while p50 latency rises only 0.65 → 1.05 s. Continuous batching fills each A10G with more sequences per decode step.
- **Per-request speed drops a little; total throughput rises a lot.** About 305 tokens/s for a single user, about 190 tokens/s per user at C=64.
- **The knee is where the app says no, not the GPU.** At C=64, `chat-api` (2 Pods × `MAX_CONCURRENCY=32`) started returning **503 + Retry-After** for 14%. These fast rejections come from uneven Pod spread and the moment a slot frees up. The GPUs weren't saturated (latency still ~1 s), so there's headroom to raise `MAX_CONCURRENCY` or add `chat-api` replicas.
- **The SLO decides capacity.** If p95 must be < 1 s, this setup handles about **32 concurrent / 35 req/s / 6.7k tokens/s** on 2 × A10G with a 0.5B model.

> **Tip:** real load tools (`k6`, `vegeta`, `locust`) add ramp profiles, histograms and streaming (TTFT) measurements. For LLMs, prefer token-aware benchmarks (`vllm bench serve`, `genai-perf`) that report TTFT, ITL and output tokens/s per concurrency level.

# 14. Monitoring Architecture

> **Why:** Kubernetes monitoring sees CPU, memory and Pods, but **not the GPU**, the most expensive part of the cluster. A GPU node can look healthy while its GPU is idle, overheating, out of memory or reporting hardware errors. GPU telemetry has to come from NVIDIA's DCGM, on every GPU node, into the same Prometheus that watches the rest of the cluster.

<figure class="arch-figure" id="monitoring-diagram" data-note="How GPU metrics flow · follow the green numbers">
<div class="svg-embed" data-src="monitoring-architecture.svg"></div>
<figcaption>Prometheus pulls metrics straight from the vLLM, DCGM and Envoy Pods; the ServiceMonitor, PodMonitors and PrometheusRule are only config. Exporters run on the GPU nodes, everything else on the system nodes, and nothing is exposed outside the cluster.</figcaption>
</figure>

| Component | Role here |
| --- | --- |
| **DCGM Exporter** | One Pod per GPU node; reads utilization, Tensor Core activity, memory, temperature, power and errors from the A10G and serves them on `:9400/metrics` |
| **vLLM `/metrics`** | The model server's own numbers per Pod on `:8000`: requests running and waiting, KV cache, tokens/s, latency |
| **Envoy `/stats/prometheus`** | Each gateway Pod on `:19001`: requests by status (2xx, 429, 503), client latency, retries, ejections, circuit breaker |
| **node-exporter, kube-state-metrics** | Node CPU, memory, disk and network, and Kubernetes object state; installed by the chart (not drawn) |
| **Prometheus Operator** | Turns the ServiceMonitor, PodMonitors and PrometheusRule (`kubectl apply`) into Prometheus config, no restarts or manual edits |
| **Prometheus** | Finds the targets through a ServiceMonitor (DCGM) and PodMonitors (vLLM, Envoy), pulls them every 15 s, keeps 7 days, answers PromQL, and evaluates the alert rules every 30 s |
| **Grafana** | Three dashboards over Prometheus: GPU hardware, the vLLM workload on each GPU, and the Envoy gateways |
| **Alertmanager** | Receives firing alerts from Prometheus, then groups, deduplicates and routes them to receivers (email, Slack, pager, SNS); none is configured yet |

## Verify the GPU Stack

DCGM Exporter reads the GPU through the NVIDIA driver, so the GPU stack from Step 2 must still work. Each GPU node should advertise one GPU:

```bash
kubectl get nodes -l workload=gpu -o custom-columns=NODE:.metadata.name,GPU:.status.allocatable.'nvidia\.com/gpu'
```

```text
NODE                           GPU
ip-10-0-112-193.ec2.internal   1
ip-10-0-150-139.ec2.internal   1
```

# 15. Create the Monitoring Namespace

> **Why:** one namespace holds the whole monitoring stack (Prometheus, Grafana, Alertmanager, DCGM Exporter, ServiceMonitors, alert rules). It's separate from the `ai` workloads for permissions and quotas, and removing it is a single delete.

```bash
kubectl create namespace monitoring
kubectl label namespace monitoring purpose=observability
kubectl get namespace monitoring --show-labels
```

```text
namespace/monitoring created
namespace/monitoring labeled
NAME         STATUS   AGE   LABELS
monitoring   Active   1s    kubernetes.io/metadata.name=monitoring,purpose=observability
```

# 16. Install Prometheus, Grafana and Alertmanager

> **Why:** one Helm chart, **kube-prometheus-stack**, installs the whole monitoring backbone. The **Prometheus Operator** adds Kubernetes objects (`ServiceMonitor`, `PrometheusRule`), so new scrape targets and alerts are YAML you `kubectl apply`, not Prometheus config edits.

[`k8s/monitoring/kube-prometheus-stack-values.yaml`](eks-gpu-llm-inference/k8s/monitoring/kube-prometheus-stack-values.yaml), with the reason for each setting:

| Setting | Why |
| --- | --- |
| Chart pinned to **93.1.1** | Repeatable installs; no surprise upgrades |
| `nodeSelector: {workload: system}` on Prometheus, Grafana, Alertmanager, operator, kube-state-metrics | Monitoring runs on the CPU nodes, never on GPU capacity |
| node-exporter `tolerations: [{operator: Exists}]` | It's a DaemonSet that must also run on the tainted GPU nodes |
| `kubeControllerManager`, `kubeScheduler`, `kubeEtcd`, `kubeProxy` disabled | EKS manages the control plane and these endpoints can't be scraped; they'd only show as "down" and fire false alerts |
| `*SelectorNilUsesHelmValues: false` | Prometheus picks up ServiceMonitors and rules from any namespace, not only ones with the Helm release label |
| `retention: 7d`, requests 200m / 1Gi, limit 2Gi | Fits on an m6i.large next to chat-api and the controllers |
| Every Service `ClusterIP` (chart default) | Nothing reachable from outside; UIs open with `kubectl port-forward` on 127.0.0.1 |

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update prometheus-community
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack --version 93.1.1 \
  -n monitoring -f k8s/monitoring/kube-prometheus-stack-values.yaml --wait --timeout 10m
kubectl -n monitoring get pods -o wide
```

```text
Release "monitoring" does not exist. Installing it now.
STATUS: deployed
NAME                                                     READY   STATUS    NODE
alertmanager-monitoring-kube-prometheus-alertmanager-0   2/2     Running   ip-10-0-112-84.ec2.internal
monitoring-grafana-6c944f9d58-cdrqb                      3/3     Running   ip-10-0-112-84.ec2.internal
monitoring-kube-prometheus-operator-758c99b9b8-mghkr     1/1     Running   ip-10-0-112-84.ec2.internal
monitoring-kube-state-metrics-857bc6d6d8-6sk4d           1/1     Running   ip-10-0-112-84.ec2.internal
monitoring-prometheus-node-exporter-4gx6t                1/1     Running   ip-10-0-112-193.ec2.internal
monitoring-prometheus-node-exporter-8pv2r                1/1     Running   ip-10-0-150-139.ec2.internal
monitoring-prometheus-node-exporter-l7tpv                1/1     Running   ip-10-0-112-84.ec2.internal
monitoring-prometheus-node-exporter-lvlqh                1/1     Running   ip-10-0-93-84.ec2.internal
prometheus-monitoring-kube-prometheus-prometheus-0       2/2     Running   ip-10-0-112-84.ec2.internal
```

Everything except node-exporter is on a system node. node-exporter runs on **all 4 nodes**, including both GPU nodes (`.193`, `.139`), thanks to the toleration.

```bash
kubectl -n monitoring get svc -o 'custom-columns=NAME:.metadata.name,TYPE:.spec.type,PORTS:.spec.ports[*].port'
kubectl get crd | grep monitoring.coreos.com
```

```text
NAME                                      TYPE        PORTS
alertmanager-operated                     ClusterIP   9093,9094,9094
monitoring-grafana                        ClusterIP   80
monitoring-kube-prometheus-alertmanager   ClusterIP   9093,8080
monitoring-kube-prometheus-operator       ClusterIP   443
monitoring-kube-prometheus-prometheus     ClusterIP   9090,8080
monitoring-kube-state-metrics             ClusterIP   8080
monitoring-prometheus-node-exporter       ClusterIP   9100
prometheus-operated                       ClusterIP   9090

alertmanagerconfigs.monitoring.coreos.com   podmonitors.monitoring.coreos.com
alertmanagers.monitoring.coreos.com         probes.monitoring.coreos.com
prometheuses.monitoring.coreos.com          prometheusagents.monitoring.coreos.com
prometheusrules.monitoring.coreos.com       scrapeconfigs.monitoring.coreos.com
servicemonitors.monitoring.coreos.com       thanosrulers.monitoring.coreos.com
```

All Services are **ClusterIP**. The chart also created 9 ServiceMonitors (API server, CoreDNS, kubelet, node-exporter, kube-state-metrics, and Prometheus, Alertmanager, Grafana and the operator themselves). GPU metrics aren't there yet; DCGM Exporter is next.

> **Note:** Prometheus storage here is an `emptyDir`, so metrics are lost if the Pod restarts. That's fine for learning. In production, add a gp3 PersistentVolume (EBS CSI driver) or remote-write to **Amazon Managed Service for Prometheus**.

# 17. Deploy NVIDIA DCGM Exporter

> **Why:** node-exporter and kube-state-metrics can't see inside the GPU. **DCGM Exporter** asks NVIDIA's Data Center GPU Manager for utilization, memory, temperature, power, clocks and errors, and publishes them in Prometheus format. As a **DaemonSet**, every GPU node gets exactly one exporter, including nodes added later.

[`k8s/monitoring/01-dcgm-exporter.yaml`](eks-gpu-llm-inference/k8s/monitoring/01-dcgm-exporter.yaml), with the reason for each setting:

| Setting | Why |
| --- | --- |
| `nodeSelector: {workload: gpu}` | GPU nodes only, using the label CloudFormation already sets; no extra `gpu=true` label needed |
| Toleration `nvidia.com/gpu:NoSchedule` | The GPU nodes are tainted; without it the Pods stay `Pending` |
| Image `dcgm-exporter:4.7.0-4.9.0` | Pinned: DCGM 4.7.0 and exporter 4.9.0, never `latest` |
| `capabilities: add [SYS_ADMIN]`, drop all, no privilege escalation | Enough for DCGM's profiling counters without a fully `privileged` container (same as NVIDIA's Helm chart) |
| No `nvidia.com/gpu` request | It *watches* the GPU and must not reserve it; vLLM keeps the whole GPU |
| `/var/lib/kubelet/pod-resources` (read-only) + `DCGM_EXPORTER_KUBERNETES=true` | Lets it map each GPU to the Pod using it, so metrics carry `namespace` / `pod` labels |
| `priorityClassName: system-node-critical` | The exporter is the last thing to be evicted under node pressure |
| `automountServiceAccountToken: false` | It never calls the Kubernetes API, so it gets no token |
| Headless Service, port named `metrics` | One endpoint per exporter Pod, so each GPU node is scraped separately; the ServiceMonitor in the next step selects the port by this name |

```bash
kubectl apply -f k8s/monitoring/01-dcgm-exporter.yaml
kubectl -n monitoring rollout status ds/dcgm-exporter --timeout=5m
kubectl -n monitoring get pods -l app=dcgm-exporter -o wide
kubectl -n monitoring get endpoints dcgm-exporter
```

```text
daemonset.apps/dcgm-exporter created
service/dcgm-exporter created
daemon set "dcgm-exporter" successfully rolled out
NAME                  READY   STATUS    RESTARTS   AGE   IP             NODE
dcgm-exporter-7nbd2   1/1     Running   0          7s    10.0.122.162   ip-10-0-112-193.ec2.internal
dcgm-exporter-hwffg   1/1     Running   0          7s    10.0.128.82    ip-10-0-150-139.ec2.internal

NAME            ENDPOINTS                            AGE
dcgm-exporter   10.0.122.162:9400,10.0.128.82:9400   7s
```

**One exporter on each GPU node**, none on the system nodes. The Service has two endpoints, one per GPU.

```bash
kubectl -n monitoring logs ds/dcgm-exporter | grep level=INFO
```

```text
level=INFO msg="Starting dcgm-exporter" Version=4.9.0
level=INFO msg="Kubernetes metrics collection enabled!"
level=INFO msg="Starting webserver"
level=INFO msg="Listening on" address=[::]:9400
```

`Kubernetes metrics collection enabled!` confirms the pod-resources mount works, so GPU metrics will name the vLLM Pod using each GPU.

# 18. Configure Prometheus Scraping

> **Why:** Prometheus doesn't know the exporters exist. A **ServiceMonitor** is a Kubernetes object that says "scrape the endpoints behind this Service". The Prometheus Operator turns it into scrape config, so new GPU nodes are scraped automatically as the DaemonSet adds exporters.

<figure class="arch-figure" id="scrape-diagram" data-note="How Prometheus finds the exporters · follow the green numbers">
<div class="svg-embed" data-src="scrape-discovery.svg"></div>
<figcaption>The Service and ServiceMonitor only tell Prometheus <em>where</em> to look. The scrape itself goes straight to each exporter Pod's IP.</figcaption>
</figure>

[`k8s/monitoring/02-dcgm-servicemonitor.yaml`](eks-gpu-llm-inference/k8s/monitoring/02-dcgm-servicemonitor.yaml):

| Setting | Why |
| --- | --- |
| `selector: {app: dcgm-exporter}` + `namespaceSelector: monitoring` | Matches the headless Service from Step 17 |
| `port: metrics` | Selects the Service port **by name**; a mismatch here is the most common "no targets" cause |
| `interval: 15s` | One sample per GPU every 15 s |
| `honorLabels: true` | DCGM labels each series with the **workload** using the GPU (`namespace=ai`, `pod=llm-…`, `container=vllm`). Without this, Prometheus renames them to `exported_pod` etc. to make room for the exporter's own Pod name |
| relabel `__meta_kubernetes_pod_node_name` → `node` | Every series says which GPU node it came from |
| `release: monitoring` label | Not required here (Step 16 lets Prometheus select any ServiceMonitor); kept so it also works with chart defaults |

```bash
kubectl apply -f k8s/monitoring/02-dcgm-servicemonitor.yaml
kubectl -n monitoring get servicemonitor dcgm-exporter
```

```text
servicemonitor.monitoring.coreos.com/dcgm-exporter created
NAME            AGE
dcgm-exporter   1s
```

After ~45 s, check the targets through the Kubernetes API server proxy (no port-forward needed):

```bash
P=/api/v1/namespaces/monitoring/services/monitoring-kube-prometheus-prometheus:9090/proxy/api/v1
kubectl get --raw "$P/targets?state=active" | jq -r '.data.activeTargets[]
  | select(.labels.job=="dcgm-exporter") | [.scrapeUrl, .labels.node, .health] | @tsv'
```

```text
http://10.0.122.162:9400/metrics   ip-10-0-112-193.ec2.internal   up
http://10.0.128.82:9400/metrics    ip-10-0-150-139.ec2.internal   up
```

Both GPU nodes are targets and **up**. What Prometheus stores for one GPU:

```bash
kubectl get --raw "$P/query?query=DCGM_FI_DEV_GPU_UTIL_RATIO" | jq -r '.data.result[0].metric | del(.__name__)
  | to_entries | map("\(.key)=\(.value)") | join(" ")'
```

```text
DCGM_FI_SYSTEM_DRIVER_VERSION=580.178.04 UUID=GPU-9156f7de-… container=vllm device=nvidia0 gpu=0
hostname=ip-10-0-150-139.ec2.internal instance=10.0.128.82:9400 job=dcgm-exporter modelName=NVIDIA A10G
namespace=ai node=ip-10-0-150-139.ec2.internal pci_bus_id=00000000:00:1E.0 pod=llm-7796487994-p9ljp service=dcgm-exporter
```

Each GPU series names the **GPU** (`modelName`, `UUID`), the **node**, and the **Pod that owns it** (`ai/llm-7796487994-p9ljp`, container `vllm`). That's the workload-level visibility for chargeback and capacity planning, already working.

**23 DCGM metrics per GPU** (57 series across both nodes):

```text
DCGM_FI_DEV_GPU_UTIL_RATIO      DCGM_FI_DEV_MEMORY_UTIL_RATIO   DCGM_FI_DEV_FB_USED_BYTES      DCGM_FI_DEV_FB_FREE_BYTES
DCGM_FI_DEV_FB_CAPACITY_BYTES   DCGM_FI_DEV_FB_RESERVED_BYTES   DCGM_FI_DEV_GPU_TEMP_CELSIUS   DCGM_FI_DEV_BOARD_POWER_WATTS
DCGM_FI_DEV_GPU_ENERGY_JOULES_TOTAL  DCGM_FI_DEV_SM_CLOCK_HERTZ DCGM_FI_DEV_MEMORY_CLOCK_HERTZ DCGM_FI_DEV_ENC_UTIL_RATIO
DCGM_FI_DEV_DEC_UTIL_RATIO      DCGM_FI_DEV_PCIE_REPLAY_TOTAL   DCGM_FI_DEV_ROW_REMAP_FAILED   DCGM_FI_DEV_ROW_REMAP_CORRECTABLE_TOTAL
DCGM_FI_DEV_ROW_REMAP_UNCORRECTABLE_TOTAL  DCGM_FI_DEV_VGPU_LICENSE_STATUS  DCGM_FI_PROF_GR_ENGINE_UTIL_RATIO
DCGM_FI_PROF_TENSOR_UTIL_RATIO  DCGM_FI_PROF_DRAM_UTIL_RATIO    DCGM_FI_PROF_PCIE_RX_BYTES     DCGM_FI_PROF_PCIE_TX_BYTES
```

> **Important:** DCGM Exporter 4.9 uses **unit-suffixed names**. Many examples online use the old names, which return nothing here:
>
> | Old name (examples online) | Name in 4.9 | Unit change |
> | --- | --- | --- |
> | `DCGM_FI_DEV_GPU_UTIL` | `DCGM_FI_DEV_GPU_UTIL_RATIO` | % → 0–1 ratio |
> | `DCGM_FI_DEV_FB_USED` | `DCGM_FI_DEV_FB_USED_BYTES` | MiB → bytes |
> | `DCGM_FI_DEV_FB_TOTAL` | `DCGM_FI_DEV_FB_CAPACITY_BYTES` | MiB → bytes |
> | `DCGM_FI_DEV_GPU_TEMP` | `DCGM_FI_DEV_GPU_TEMP_CELSIUS` | — |
> | `DCGM_FI_DEV_POWER_USAGE` | `DCGM_FI_DEV_BOARD_POWER_WATTS` | — |
>
> Always check the exporter's actual `/metrics` (next step) before writing queries, dashboards or alerts.

# 19. Inspect Raw GPU Metrics

> **Why:** check the exporter **before** Prometheus or Grafana. If a metric isn't on `:9400/metrics`, no query or dashboard can show it. The raw page also gives the exact metric names, which change between exporter versions.

Port-forward one exporter Pod to your laptop (127.0.0.1 only):

```bash
POD=$(kubectl -n monitoring get pod -l app=dcgm-exporter -o jsonpath='{.items[0].metadata.name}')
kubectl -n monitoring port-forward --address 127.0.0.1 pod/$POD 19400:9400
```

```text
Forwarding from 127.0.0.1:19400 -> 9400
```

> **Note:** if `port-forward` says `address already in use`, pick another local port.

In a second terminal:

```bash
curl -s http://127.0.0.1:19400/metrics | grep -c '^# HELP'                  # how many metrics
curl -s http://127.0.0.1:19400/metrics | grep -E '^# (HELP|TYPE) DCGM_FI_DEV_GPU_UTIL_RATIO|^DCGM_FI_DEV_GPU_UTIL_RATIO'
```

```text
23
# HELP DCGM_FI_DEV_GPU_UTIL_RATIO GPU utilization as a ratio.
# TYPE DCGM_FI_DEV_GPU_UTIL_RATIO gauge
DCGM_FI_DEV_GPU_UTIL_RATIO{gpu="0",UUID="GPU-1ed20cea-2106-cc09-42cc-abd7c2405706",pci_bus_id="00000000:00:1E.0",device="nvidia0",modelName="NVIDIA A10G",hostname="ip-10-0-112-193.ec2.internal",DCGM_FI_SYSTEM_DRIVER_VERSION="580.178.04",container="vllm",namespace="ai",pod="llm-7796487994-5gv4l"} 0
```

Each line is **name{labels} value**: one GPU (`gpu="0"`, its `UUID`, `NVIDIA A10G`), the driver, and the **Pod using it** (`ai/llm-…5gv4l`, container `vllm`). `# TYPE gauge` means the value goes up and down; `_TOTAL` metrics are **counters** that only grow.

All values, labels removed:

```bash
curl -s http://127.0.0.1:19400/metrics | grep -v '^#' | sed -E 's/\{.*\} / /' | column -t
```

```text
DCGM_FI_DEV_BOARD_POWER_WATTS              90.684
DCGM_FI_DEV_DEC_UTIL_RATIO                 0
DCGM_FI_DEV_ENC_UTIL_RATIO                 0
DCGM_FI_DEV_FB_CAPACITY_BYTES              2.4146608128e+10
DCGM_FI_DEV_FB_FREE_BYTES                  3.488284672e+09
DCGM_FI_DEV_FB_RESERVED_BYTES              2.00802304e+08
DCGM_FI_DEV_FB_USED_BYTES                  2.0457521152e+10
DCGM_FI_DEV_GPU_ENERGY_JOULES_TOTAL        43359
DCGM_FI_DEV_GPU_TEMP_CELSIUS               38
DCGM_FI_DEV_GPU_UTIL_RATIO                 0
DCGM_FI_DEV_MEMORY_CLOCK_HERTZ             6.251e+09
DCGM_FI_DEV_MEMORY_UTIL_RATIO              0
DCGM_FI_DEV_PCIE_REPLAY_TOTAL              0
DCGM_FI_DEV_ROW_REMAP_CORRECTABLE_TOTAL    0
DCGM_FI_DEV_ROW_REMAP_FAILED               0
DCGM_FI_DEV_ROW_REMAP_UNCORRECTABLE_TOTAL  0
DCGM_FI_DEV_SM_CLOCK_HERTZ                 1.71e+09
DCGM_FI_DEV_VGPU_LICENSE_STATUS            0
DCGM_FI_PROF_DRAM_UTIL_RATIO               0
DCGM_FI_PROF_GR_ENGINE_UTIL_RATIO          0
DCGM_FI_PROF_PCIE_RX_BYTES                 106579
DCGM_FI_PROF_PCIE_TX_BYTES                 157625
DCGM_FI_PROF_TENSOR_UTIL_RATIO             0
```

| Group | Metrics | Reading now (idle) |
| --- | --- | --- |
| **Busy** | `GPU_UTIL_RATIO`, `MEMORY_UTIL_RATIO`, `PROF_GR_ENGINE_UTIL_RATIO`, `PROF_TENSOR_UTIL_RATIO`, `PROF_DRAM_UTIL_RATIO` | All 0: no requests. `TENSOR` shows whether the Tensor Cores (the matrix maths LLMs use) are working |
| **Memory** | `FB_USED_BYTES`, `FB_FREE_BYTES`, `FB_CAPACITY_BYTES`, `FB_RESERVED_BYTES` | 20.5 GB used of 24.1 GB, **85% (Step 3)**, even when idle |
| **Thermal / power** | `GPU_TEMP_CELSIUS`, `BOARD_POWER_WATTS`, `GPU_ENERGY_JOULES_TOTAL` | 38 °C, 91 W |
| **Clocks** | `SM_CLOCK_HERTZ`, `MEMORY_CLOCK_HERTZ` | 1.71 GHz SM, 6.25 GHz memory |
| **Health** | `ROW_REMAP_*`, `PCIE_REPLAY_TOTAL` | All 0: no memory row remaps, no PCIe retries |
| **Data in/out** | `PROF_PCIE_RX_BYTES`, `PROF_PCIE_TX_BYTES` | ~100–160 KB/s between CPU and GPU |
| Not used here | `DEC/ENC_UTIL_RATIO` (video), `VGPU_LICENSE_STATUS` | 0 |

Cross-check with `nvidia-smi` in the vLLM Pod on the same GPU:

```bash
kubectl -n ai exec llm-7796487994-5gv4l -- nvidia-smi \
  --query-gpu=uuid,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.sm --format=csv
```

```text
uuid, utilization.gpu [%], memory.used [MiB], memory.total [MiB], temperature.gpu, power.draw [W], clocks.current.sm [MHz]
GPU-1ed20cea-2106-cc09-42cc-abd7c2405706, 0 %, 19510 MiB, 23028 MiB, 38, 90.79 W, 1710 MHz
```

Same GPU (`UUID`), same numbers: 19,510 MiB = 20.46 GB used, 23,028 MiB = 24.15 GB total, 38 °C, ~91 W, 1,710 MHz. The exporter is reading the GPU correctly.

> **Tip:** the GPU `UUID` changed from Step 18 (`GPU-10dda6c2…` → `GPU-1ed20cea…`) on the same node name. The instance was **stopped and started** overnight, and EC2 placed it on a different physical host with a different GPU. Dashboards should group by `node` or `pod`, not by `UUID`.

# 20. Query GPU Metrics with PromQL

> **Why:** Prometheus now stores every GPU sample. **PromQL** turns those samples into answers ("how busy is each GPU?", "which Pod holds the memory?"). Every Grafana panel and alert in the next steps is one of these queries.

Open Prometheus on your laptop (127.0.0.1 only), then browse to **http://127.0.0.1:9090** → *Query*:

```bash
kubectl -n monitoring port-forward --address 127.0.0.1 svc/monitoring-kube-prometheus-prometheus 9090:9090
```

```text
Forwarding from 127.0.0.1:9090 -> 9090
```

The same queries work from a terminal through the HTTP API:

```bash
q(){ curl -s --get http://127.0.0.1:9090/api/v1/query --data-urlencode "query=$1" \
  | jq -r '.data.result[] | [(.metric.node // "-"), (.metric.pod // "-"), .value[1]] | @tsv'; }
```

## The four core queries (idle GPUs)

| Signal | PromQL (DCGM Exporter 4.9 names) |
| --- | --- |
| Utilization % | `avg by (node, gpu) (DCGM_FI_DEV_GPU_UTIL_RATIO) * 100` |
| Memory used % | `100 * DCGM_FI_DEV_FB_USED_BYTES / DCGM_FI_DEV_FB_CAPACITY_BYTES` |
| Temperature °C | `max by (node, gpu) (DCGM_FI_DEV_GPU_TEMP_CELSIUS)` |
| Power W | `avg by (node, gpu) (DCGM_FI_DEV_BOARD_POWER_WATTS)` |

```text
== Utilization %
ip-10-0-150-139.ec2.internal   0
ip-10-0-112-193.ec2.internal   0
== Memory used %
ip-10-0-150-139.ec2.internal   llm-7796487994-8b28n   84.72
ip-10-0-112-193.ec2.internal   llm-7796487994-5gv4l   84.72
== Temperature °C
ip-10-0-150-139.ec2.internal   34
ip-10-0-112-193.ec2.internal   38
== Power W
ip-10-0-150-139.ec2.internal   92.3
ip-10-0-112-193.ec2.internal   90.9
```

| PromQL piece | Meaning |
| --- | --- |
| `avg by (node, gpu) (…)` | Collapse series to one per GPU, keeping only those labels |
| `* 100` | The 4.9 exporter reports ratios (0–1); multiply for a percentage |
| `A / B` | Divides series with **matching labels**: used ÷ capacity for the same GPU |
| `max_over_time(x[2m])` | Highest value in the last 2 minutes: catches peaks between scrapes |

GPU memory by workload, possible because of the Pod labels from Step 18:

```bash
q 'sum by (namespace, pod) (DCGM_FI_DEV_FB_USED_BYTES) / 1e9'
```

```text
-   llm-7796487994-8b28n   20.46
-   llm-7796487994-5gv4l   20.46
```

Each vLLM replica holds **20.5 GB** of its GPU, 85% (Step 3).

<figure class="shot">
<img src="assets/screenshots/prometheus-gpu-memory-by-pod.png" alt="Prometheus Query page running sum by (namespace, pod) (DCGM_FI_DEV_FB_USED_BYTES) / 1e9, showing two series: namespace ai, pod llm-7796487994-8b28n at 20.54 and pod llm-7796487994-5gv4l at 20.51" loading="lazy">
<figcaption>The same query in the Prometheus UI (<code>http://127.0.0.1:9090</code> → Query → Table): one row per vLLM Pod, about 20.5 GB of GPU memory each.</figcaption>
</figure>

## Under load

60 seconds of 32 concurrent `/v1/ask` requests (400 tokens each) straight to `chat-api`, then the peak of each signal:

```bash
kubectl -n ai run gpuload --image=curlimages/curl:8.11.1 --restart=Never \
  --overrides='{"spec":{"nodeSelector":{"workload":"system"}}}' --command -- sleep 600
kubectl -n ai wait --for=condition=Ready pod/gpuload --timeout=90s
kubectl -n ai exec gpuload -- sh -c 'end=$(( $(cut -d. -f1 /proc/uptime) + 60 ))
  for w in $(seq 1 32); do ( while [ $(cut -d. -f1 /proc/uptime) -lt $end ]; do
    curl -s -o /dev/null -X POST http://chat-api.ai.svc.cluster.local/v1/ask -H "Content-Type: application/json" \
      -d "{\"question\":\"Explain how GPUs speed up LLM inference.\",\"max_tokens\":400}"; done ) & done; wait'
kubectl -n ai delete pod gpuload

q 'max by (node) (max_over_time(DCGM_FI_DEV_GPU_UTIL_RATIO[2m])) * 100'
q 'max by (node) (max_over_time(DCGM_FI_PROF_TENSOR_UTIL_RATIO[2m])) * 100'
q 'max by (node) (max_over_time(DCGM_FI_DEV_BOARD_POWER_WATTS[2m]))'
q 'max by (node) (max_over_time(DCGM_FI_DEV_GPU_TEMP_CELSIUS[2m]))'
```

| Peak in the last 2 min | `ip-10-0-112-193` | `ip-10-0-150-139` | Idle |
| --- | --- | --- | --- |
| GPU utilization | **100%** | **99%** | 0% |
| Tensor Core activity | 9.1% | 8.9% | 0% |
| Power | 187 W | 192 W | ~91 W |
| Temperature | 50 °C | 46 °C | 34–38 °C |

Both GPUs got the load, as the least-request routing from Step 9 intends.

> **Important:** **100% GPU utilization doesn't mean the GPU is full.** It only means the GPU was *doing something* all the time, like a shop that's open all day but nearly empty.
>
> - **What was really busy:** the Tensor Cores, which do the heavy maths, worked only **~9%** of the time, and power was ~190 W of the 300 W limit.
> - **Why:** the model writes one token at a time. For each token the GPU mostly **reads weights from memory**, then does a little maths, so it waits on memory, not on compute. A small 0.5B model makes this even more obvious.
> - **What it means:** this GPU has spare capacity. It can take more requests at once, or a bigger model, before it's truly full.
> - **What to watch instead:** Tensor Core use (`PROF_TENSOR_UTIL_RATIO`), memory activity (`PROF_DRAM_UTIL_RATIO`), and vLLM's queue and KV cache (Step 24). If requests start **waiting** in vLLM, that's the real "full".

# 21. Access Grafana

> **Why:** Prometheus answers one query at a time. **Grafana** puts many queries on one screen as graphs that refresh by themselves, so you can watch the GPUs over hours instead of re-running PromQL.

The chart created an `admin` user with a random 40-character password, stored in a Kubernetes Secret. Copy it to the clipboard without printing it:

```bash
kubectl -n monitoring get secret monitoring-grafana -o jsonpath='{.data.admin-password}' | base64 -d | pbcopy
```

Open Grafana on your laptop (127.0.0.1 only) and leave it running:

```bash
kubectl -n monitoring port-forward --address 127.0.0.1 svc/monitoring-grafana 3000:80
```

```text
Forwarding from 127.0.0.1:3000 -> 3000
```

Browse to **http://127.0.0.1:3000** and sign in as **`admin`** with the copied password.

Check it from a terminal:

```bash
curl -s http://127.0.0.1:3000/api/health
curl -s -o /dev/null -w "without login: %{http_code}\n" http://127.0.0.1:3000/api/datasources
U=admin; P=$(kubectl -n monitoring get secret monitoring-grafana -o jsonpath='{.data.admin-password}' | base64 -d)
curl -s -u "$U:$P" http://127.0.0.1:3000/api/datasources | jq -r '.[] | [.name, .url, .isDefault] | @tsv'
```

```text
{ "database": "ok", "version": "13.3.0" }
without login: 401
Alertmanager   http://monitoring-kube-prometheus-alertmanager.monitoring:9093/   false
Prometheus     http://monitoring-kube-prometheus-prometheus.monitoring:9090/     true
```

| Result | Meaning |
| --- | --- |
| `database: ok`, Grafana 13.3.0 | Grafana is healthy |
| `without login: 401` | Nothing is readable without signing in, even on 127.0.0.1 |
| **Prometheus** data source, `isDefault: true` | Already wired to Prometheus by its in-cluster Service name, so panels work with no setup |
| **Alertmanager** data source | Shows alerts inside Grafana (Step 23) |

> **Tip:** to change the Grafana admin password (for example after it has been shown somewhere), run `kubectl -n monitoring exec deploy/monitoring-grafana -c grafana -- grafana cli admin reset-admin-password '<new>'`, and update the Secret to match. For anything shared, use SSO (Amazon Managed Grafana with IAM Identity Center) instead of a local admin.

The chart also installed **25 ready-made dashboards** (Dashboards → Browse), for example *Kubernetes / Compute Resources / Cluster*, *Kubernetes / Compute Resources / Pod* and *Node Exporter / Nodes*. They cover CPU, memory, network and disk, but **none show the GPU**. That's the next step.

> **Note:** Grafana's own data (users, dashboards you create in the UI) lives in an `emptyDir` here, so it's lost if the Pod restarts. Keep dashboards as JSON in Git and load them from a ConfigMap (next step), or add a PersistentVolume.

# 22. Build a GPU Dashboard

> **Why:** the 25 built-in dashboards don't show the GPU. This one puts the PromQL from Step 20 on one screen. It's stored as **JSON in a ConfigMap in Git**, not clicked together in the UI, so it survives Grafana restarts and is rebuilt the same way on any cluster.

[`k8s/monitoring/03-gpu-dashboard.yaml`](eks-gpu-llm-inference/k8s/monitoring/03-gpu-dashboard.yaml) is a ConfigMap labelled **`grafana_dashboard: "1"`**. A sidecar container in the Grafana Pod watches every namespace for that label, writes the JSON into Grafana and tells it to reload.

| Row | Panels | Query (simplified) |
| --- | --- | --- |
| Summary | GPUs reporting · Avg GPU utilization · Avg Tensor Core activity · Max temperature | `count(…)`, `avg(…) * 100`, `max(…)` |
| Busy | GPU utilization % · **Tensor Core activity %** | `DCGM_FI_DEV_GPU_UTIL_RATIO`, `DCGM_FI_PROF_TENSOR_UTIL_RATIO` |
| Memory | GPU memory used % · GPU memory **by Pod** | `FB_USED_BYTES / FB_CAPACITY_BYTES`, `sum by (namespace, pod)` |
| Heat and power | Temperature °C · Power W | `GPU_TEMP_CELSIUS`, `BOARD_POWER_WATTS` |
| Deeper | Memory bandwidth activity % · SM clock | `PROF_DRAM_UTIL_RATIO`, `SM_CLOCK_HERTZ` |

Two dropdowns at the top: **Data source** (Prometheus) and **GPU node** (`label_values(…, node)`, All by default), so the same dashboard works with 1 or 100 GPU nodes. It refreshes every 15 s, matching the scrape interval.

```bash
kubectl apply -f k8s/monitoring/03-gpu-dashboard.yaml
kubectl -n monitoring logs deploy/monitoring-grafana -c grafana-sc-dashboard --since=1m | tail -2
```

```text
configmap/gpu-dcgm-dashboard created
{"level": "INFO", "msg": "Writing /tmp/dashboards/gpu-dcgm.json (ascii)"}
{"level": "INFO", "msg": "None sent to http://localhost:3000/api/admin/provisioning/dashboards/reload. Response: 200 OK {\"message\":\"Dashboards config reloaded\"}"}
```

Check it through the Grafana API:

```bash
P=$(kubectl -n monitoring get secret monitoring-grafana -o jsonpath='{.data.admin-password}' | base64 -d)
curl -s -u "admin:$P" "http://127.0.0.1:3000/api/search?query=DCGM" | jq -r '.[] | [.title, .url] | @tsv'
curl -s -u "admin:$P" http://127.0.0.1:3000/api/dashboards/uid/gpu-dcgm | jq -r '.meta.provisioned, (.dashboard.panels | length)'
```

```text
GPU / NVIDIA DCGM (A10G)   /d/gpu-dcgm/gpu-nvidia-dcgm-a10g
true
12
```

`provisioned: true` means it came from the ConfigMap; to change it, edit the YAML and `kubectl apply` again.

Open **http://127.0.0.1:3000/d/gpu-dcgm** (Grafana port-forward from Step 21). To see the panels move, run load as in Step 20.

<figure class="shot">
<img src="assets/screenshots/grafana-gpu-dashboard-under-load.png" alt="Grafana GPU / NVIDIA DCGM (A10G) dashboard over the last hour with two load bursts: 2 GPUs reporting, GPU utilization 100%, Tensor Core activity about 9%, memory used 85% (19.1 GiB per vLLM Pod), temperature 49 to 52 °C, power 183 to 195 W, memory bandwidth activity about 55%, SM clock 1.71 GHz" loading="lazy">
<figcaption>The dashboard over the last hour, with two load bursts (Step 20 at ~10:53 and this step at ~11:32). Under load, GPU utilization reaches <b>100%</b>, Tensor Core activity <b>~9%</b> and memory bandwidth <b>~55%</b>. Memory stays flat at <b>85%</b> (Step 3): 19.1 GiB per vLLM Pod, the same 20.5 GB shown elsewhere (Grafana counts in GiB, 1 GiB = 1.074 GB). Power rises from ~92 W to ~190 W, temperature to ~50 °C.</figcaption>
</figure>


# 23. Configure GPU Alerts

> **Why:** nobody watches a dashboard all night. An **alert rule** is a PromQL condition that Prometheus checks every 30 s; if it stays true for the `for:` time, the alert **fires** and goes to **Alertmanager**, which groups it and sends it to people (email, Slack, pager).

<figure class="arch-figure" id="alert-diagram" data-note="How an alert fires · follow the green numbers">
<div class="svg-embed" data-src="alert-flow.svg"></div>
<figcaption>A rule only fires after its condition stays true for the whole <code>for:</code> time, so short spikes stay in Pending. Firing alerts reach Alertmanager, which routes them to a receiver; none is configured here yet.</figcaption>
</figure>

[`k8s/monitoring/04-gpu-alerts.yaml`](eks-gpu-llm-inference/k8s/monitoring/04-gpu-alerts.yaml) is a **PrometheusRule**; the operator loads it into Prometheus like the ServiceMonitor in Step 18.

| Alert | Fires when | For | Severity | Why this threshold |
| --- | --- | --- | --- | --- |
| `GPUExporterDown` | `up{job="dcgm-exporter"} == 0` | 5m | warning | Without the exporter every other GPU alert is blind |
| `GPUHighTemperature` | temperature `> 80` °C | 5m | warning | The A10G slows its clocks when hot; under load here it reached ~50 °C |
| `GPUMemoryPressure` | memory used `> 95%` | 10m | warning | **Not 90%**: vLLM holds **85%** all the time (Step 3), so 90% would be almost normal. Above 95% means something extra is on the GPU |
| `GPURowRemapFailed` | `DCGM_FI_DEV_ROW_REMAP_FAILED > 0` | 1m | critical | GPU memory has a bad row it couldn't replace: hardware fault, replace the instance |
| `GPUUncorrectableMemoryErrors` | `increase(…ROW_REMAP_UNCORRECTABLE_TOTAL[15m]) > 0` | — | critical | Uncorrectable memory errors; answers may be wrong |
| `GPUIdle` | no GPU work for 1 h, sustained 1 h | 1h | info | Cost: an idle g5.xlarge still costs ~$1/hour |

> **Note:** examples online often alert on ECC errors (`DCGM_FI_DEV_ECC_SBE_VOL_TOTAL`). This exporter doesn't publish ECC counters (Step 19), so the two **row-remap** alerts cover memory hardware health instead.

```bash
kubectl apply -f k8s/monitoring/04-gpu-alerts.yaml
kubectl -n monitoring get prometheusrule gpu-alerts
```

```text
prometheusrule.monitoring.coreos.com/gpu-alerts created
NAME         AGE
gpu-alerts   0s
```

About 20 s later Prometheus has loaded the group, and after the first evaluation every rule is healthy and quiet:

```bash
curl -s http://127.0.0.1:9090/api/v1/rules | jq -r '.data.groups[] | select(.name=="gpu.rules")
  | .rules[] | [.name, .health, .state, .labels.severity] | @tsv'
```

```text
GPUExporterDown                ok   inactive   warning
GPUHighTemperature             ok   inactive   warning
GPUMemoryPressure              ok   inactive   warning
GPURowRemapFailed              ok   inactive   critical
GPUUncorrectableMemoryErrors   ok   inactive   critical
GPUIdle                        ok   inactive   info
```

`health: ok` means the PromQL is valid and returned data; `inactive` means the condition is false. Open **http://127.0.0.1:9090/alerts** to see the same list.

## See the alerts in Grafana

Grafana shows the same rules: **Alerting → Alert rules** (**http://127.0.0.1:3000/alerting/list**), search `datasource:Prometheus`, **List** view.

<figure class="shot">
<img src="assets/screenshots/grafana-alert-rules.png" alt="Grafana Alerting, Alert rules page filtered by datasource:Prometheus in List view: GPUExporterDown, GPUHighTemperature, GPUMemoryPressure, GPURowRemapFailed and GPUUncorrectableMemoryErrors are Normal (green); GPUIdle is Pending (orange) with 2 instances; each rule comes from the gpu-alerts rule file, group gpu.rules" loading="lazy">
<figcaption>The 6 GPU rules in Grafana, read from Prometheus (file <code>monitoring-gpu-alerts-….yaml</code>, group <code>gpu.rules</code>). Five are <b>Normal</b>. <b>GPUIdle</b> is <b>Pending</b> on both GPUs (<i>2 instances</i>): there has been no GPU work for over an hour, and it fires once that lasts another hour.</figcaption>
</figure>

| Where | What you see |
| --- | --- |
| Grafana → **Alerting → Alert rules** | Every rule and its state (Normal / Pending / Firing), under **Data source-managed** |
| Grafana → **Alerting → Active notifications** (source: *Alertmanager*) | Alerts that have **fired** and reached Alertmanager |
| Prometheus → **http://127.0.0.1:9090/alerts** | The same rules, with their PromQL |

These rules are **data source-managed**: they live in Prometheus (from the PrometheusRule), so Grafana only displays them. Change them in `04-gpu-alerts.yaml`, not in the Grafana UI.

# 24. Workload-Level GPU Visibility

> **Why:** "GPU 100% busy" says nothing about **who** is using it or **what they get** from it. Joining GPU metrics (DCGM) with the model server's own metrics (vLLM) per Pod answers: *which workload holds this GPU, how much useful work (tokens) does it produce, and is it about to be full?* That's the basis for chargeback, capacity planning and right-sizing.

## Who uses each GPU

Already working since Step 18: DCGM reads kubelet's **pod-resources** API (the read-only mount in Step 17) and `honorLabels: true` keeps the workload labels.

```bash
q 'sum by (namespace, pod, node, modelName) (DCGM_FI_DEV_FB_USED_BYTES)'
```

| namespace | pod | node | GPU | GPU memory |
| --- | --- | --- | --- | --- |
| ai | llm-7796487994-5gv4l | ip-10-0-112-193 | NVIDIA A10G | 20.6 GB |
| ai | llm-7796487994-8b28n | ip-10-0-150-139 | NVIDIA A10G | 20.6 GB |

<figure class="arch-figure" id="workload-diagram" data-note="How GPU and vLLM metrics are joined per Pod">
<div class="svg-embed" data-src="workload-join.svg"></div>
<figcaption>Both metric sources carry the same <code>namespace</code>, <code>pod</code> and <code>node</code> labels, so PromQL can combine them per Pod, and every GPU can be traced from hardware to the team that uses it.</figcaption>
</figure>

## What each workload gets: scrape vLLM

vLLM publishes its own metrics on `/metrics` (port 8000). Prometheus now scrapes them every 15 s, so they're kept as history and can be graphed and alerted on. [`k8s/monitoring/05-vllm-podmonitor.yaml`](eks-gpu-llm-inference/k8s/monitoring/05-vllm-podmonitor.yaml):

| Setting | Why |
| --- | --- |
| **PodMonitor** (not ServiceMonitor) | Selects the vLLM Pods directly by `app: llm`; the `llm` Service has no labels to select on |
| `namespaceSelector: ai`, `port: http` | The vLLM container port (8000), named `http` |
| relabel `__meta_kubernetes_pod_node_name` → `node` | Same `node` label as the DCGM series |
| No API key | vLLM serves `/metrics` without it; it's reachable only inside the cluster (ClusterIP) |

```bash
kubectl apply -f k8s/monitoring/05-vllm-podmonitor.yaml
curl -s 'http://127.0.0.1:9090/api/v1/targets?state=active' | jq -r '.data.activeTargets[]
  | select(.scrapePool | test("vllm")) | [.scrapeUrl, .labels.pod, .labels.node, .health] | @tsv'
```

```text
podmonitor.monitoring.coreos.com/vllm created
http://10.0.101.52:8000/metrics   llm-7796487994-5gv4l   ip-10-0-112-193.ec2.internal   up
http://10.0.143.98:8000/metrics   llm-7796487994-8b28n   ip-10-0-150-139.ec2.internal   up
```

Each vLLM series carries `namespace=ai`, `pod=llm-…`, `node=…`, `model_name=qwen2.5-0.5b-instruct`: the **same Pod labels as the GPU series**, so the two can be joined.

## A dashboard for the workload

A second dashboard, **Workload: vLLM on each GPU**, sits next to the GPU hardware one from Step 22: same ConfigMap pattern, file [`k8s/monitoring/06-vllm-dashboard.yaml`](eks-gpu-llm-inference/k8s/monitoring/06-vllm-dashboard.yaml).

```bash
kubectl apply -f k8s/monitoring/06-vllm-dashboard.yaml
```

```text
configmap/vllm-workload-dashboard created
```

Open **http://127.0.0.1:3000/d/vllm-workload**. A **vLLM Pod** dropdown filters every panel, and a link at the top jumps to the GPU dashboard.

<figure class="shot">
<img src="assets/screenshots/grafana-vllm-workload.png" alt="Grafana dashboard Workload: vLLM on each GPU during two load runs: 2 vLLM replicas up, 46 requests running, 0 waiting, 9K output tokens per second, time to first token p95 32.4 ms, max KV cache 0.3%; per-Pod graphs show about 23 running requests and 14 finished requests per second on each Pod, about 4.6K output and 590 prompt tokens per second each, 0 preemptions, time to first token 32 to 34 ms, 9.5 ms per output token and 2.4 s end to end" loading="lazy">
<figcaption>Look at <b>Requests waiting</b>: it stays at <b>0</b> under load, so vLLM still has room; the per-Pod rows below show both GPUs doing the same work.</figcaption>
</figure>

| Row | Panels | Under load (48 concurrent) |
| --- | --- | --- |
| Summary | Replicas up · Requests running · **Requests waiting** · Output tokens/s · TTFT p95 · Max KV cache | 2 · 48 · **0** · 9,030 · 33 ms · 0.3% |
| Load and queue | Requests running / waiting · Finished requests/s · KV cache used % | 24 + 24 running · 14.2 / 13.2 req/s · 0.3% |
| Tokens | Output tokens/s · Prompt tokens/s · Preemptions/min | 4,670 / 4,360 · 585 / 565 · 0 |
| Latency (p95) | Time to first token · Time per output token · End-to-end (+ queue time) | 32–34 ms · 9.5 ms · 2.4 s |
| The GPU behind each Pod | GPU busy % vs Tensor Core % · **Output tokens per joule** · Which Pod uses which GPU | 100% vs 10% · 25.6 / 23.1 · table |

**Output tokens per joule** is the workload-level join: vLLM's tokens/s divided by DCGM's GPU power, matched on the `pod` label (`/ on (pod)`). It shows how much useful work each GPU turns out per unit of energy, the number to compare when trying another batch size, model or GPU type.

What the load shows:

- **0 waiting** with 24 running per Pod: vLLM still has room. The limit hit first is chat-api's `MAX_CONCURRENCY=32` per Pod (Step 12), not the GPU.
- **KV cache at 0.3%**, **0 preemptions**: a 0.5B model with 4k context barely uses the KV cache vLLM reserved. A bigger model would.
- **TTFT ~33 ms**, **~9.5 ms per token**, ~2.4 s for a 400-token answer: users see text almost immediately and it streams at ~100 tokens/s each.

# 25. Envoy Gateway Dashboard

> **Why:** the Envoy gateways sit in front of everything. The rate limit, retries, outlier detection and circuit breaker from Step 9 all live there, and so does the latency users actually feel. The GPU and vLLM dashboards can't see any of that, so the gateways get their own dashboard.

## Scrape both gateways

[`k8s/monitoring/07-envoy-podmonitor.yaml`](eks-gpu-llm-inference/k8s/monitoring/07-envoy-podmonitor.yaml) is a PodMonitor for the Envoy Pods in `envoy-gateway-system`:

| Setting | Why |
| --- | --- |
| `selector: app.kubernetes.io/component: proxy`, `managed-by: envoy-gateway` | Every Envoy Pod Envoy Gateway runs, for both Gateways |
| `port: metrics`, `path: /stats/prometheus` | Envoy's Prometheus endpoint on port 19001 |
| relabel owning-gateway label → `gateway` | Each series says `public-gw` or `llm-gw` |

```bash
kubectl apply -f k8s/monitoring/07-envoy-podmonitor.yaml
curl -s 'http://127.0.0.1:9090/api/v1/targets?state=active' | jq -r '.data.activeTargets[]
  | select(.scrapePool | test("envoy-gateways")) | [.labels.gateway, .labels.pod, .health] | @tsv'
```

```text
podmonitor.monitoring.coreos.com/envoy-gateways created
public-gw   envoy-gateway-public-gw-22089d5a-7648569964-xtb4v   up
llm-gw      envoy-gateway-llm-gw-b8f0dbb0-69b9fffc99-c727b      up
llm-gw      envoy-gateway-llm-gw-b8f0dbb0-69b9fffc99-gtsr2      up
public-gw   envoy-gateway-public-gw-22089d5a-7648569964-4g4z9   up
```

## The dashboard

[`k8s/monitoring/08-envoy-dashboard.yaml`](eks-gpu-llm-inference/k8s/monitoring/08-envoy-dashboard.yaml), same ConfigMap pattern as Step 22:

```bash
kubectl apply -f k8s/monitoring/08-envoy-dashboard.yaml
```

```text
configmap/envoy-gateways-dashboard created
```

Open **http://127.0.0.1:3000/d/envoy-gateways**. A **Gateway** dropdown filters the panels; links at the top jump to the vLLM and GPU dashboards.

<figure class="shot">
<img src="assets/screenshots/grafana-envoy-gateways.png" alt="Grafana dashboard Gateways: Envoy over the last hour: 4 Envoy Pods live, 40.1 requests per second served, 200 per second rate-limited, client p95 948 ms, 2 healthy vLLM backends, 0 retries; graphs of responses by status, client latency p50 479 ms, p95 948 ms and p99 990 ms, open connections, about 20 requests per second on each Envoy Pod, 2 of 2 healthy backends, average latency of about 490 ms at each hop, and flat zero lines for retries, outlier ejections, circuit-breaker overflow and upstream timeouts" loading="lazy">
<figcaption>Look at <b>Responses/s by status</b>: served traffic flattens at <b>40 req/s</b> while everything above it gets <b>429</b>, and the protection row stays at <b>0</b>.</figcaption>
</figure>

Results under 4 minutes of 24 concurrent clients sending through `public-gw` (50–200 tokens each):

| Row | Panels | Result |
| --- | --- | --- |
| Summary | Envoy Pods live · Served/s · Rate-limited/s · Client p95 · Healthy vLLM backends · Retries/min | 4 · **40/s** · **194/s** · 0.95 s · 2 · 0 |
| Traffic (public-gw) | Responses/s by status · Client latency p50 / p95 / p99 · Open client connections | 40/s 2xx, 194/s 4xx (all **429**), 0 5xx · **0.48 / 0.95 / 0.99 s** · 20 |
| Inside (llm-gw) | Requests/s per Envoy Pod · Healthy backends · Average latency at each hop | ~20/s on each of the 4 Pods · 2 of 2 on both gateways · 0.492 → 0.481 → 0.484 s |
| Protection | Retries/min · Outlier ejections · Circuit-breaker overflow/min · Upstream timeouts/min | all **0** |

What it shows:

- **The edge rate limit works exactly as set.** 40/s served = 2 Envoy Pods × 20/s (Step 12); the other ~83% got **429** at the edge and never reached chat-api or a GPU.
- **Client latency counts only forwarded requests.** The 429s are rejected in under 1 ms; including them would drag p50 down to 0.3 ms and hide what served users wait.
- **The gateways add almost nothing.** The averages at public-gw, llm-gw and inside vLLM are within ~10 ms of each other (the small differences are measurement noise between the three sources), so almost all of the time is the model generating tokens.
- **Both Envoy Pods of each gateway share the load** (~20/s each), and **both vLLM backends stay healthy** with no retries, ejections or circuit-breaker overflow. If a vLLM Pod failed, *Healthy backends* would drop to 1 and *Outlier ejections* would rise.

> **Note:** p50/p95/p99 come from Envoy's latency buckets, so they're estimates; the per-hop averages are exact (sum ÷ count).

# Key Takeaway

> **GPU clusters need GPU-specific observability on top of normal Kubernetes monitoring.** Kubernetes sees Pods, CPU and memory; it can't see inside the GPU, the model server or the gateway. Each of those needs its own metrics, all collected in one Prometheus.

| Source | Answers | Collected by |
| --- | --- | --- |
| **DCGM Exporter** (GPU) | Is the GPU busy, hot, full, healthy? | DaemonSet + ServiceMonitor (Steps 17–18) |
| **vLLM** (model server) | Are requests waiting? How many tokens/s? How fast is the first token? | PodMonitor (Step 24) |
| **Envoy** (gateways) | How long do clients wait? How many get 429/503? Are retries or ejections happening? | PodMonitor (Step 25) |

What to remember:

- **100% GPU utilization ≠ full.** It only means a kernel was running. Tensor Cores were ~10% busy; the GPU waits on memory, not maths (Step 20). The real "full" signal is **vLLM requests waiting > 0**.
- **85% GPU memory is normal for vLLM** (Step 3), so memory alerts start at 95% (Step 23).
- **Labels make it useful.** With `honorLabels` and pod-resources, every GPU series names the Pod using it, so GPU, vLLM and Envoy metrics join per Pod: *tokens per joule*, *which team uses which GPU* (Step 24).
- **Measure what users feel at the edge.** Client latency belongs at `public-gw`, excluding instant 429s; each layer added only ~6–10 ms, the model is the rest (Step 25).
- **Check the exporter's `/metrics` first.** DCGM Exporter 4.9 renamed its metrics (`…_RATIO`, `…_BYTES`); queries copied from older examples return nothing (Steps 18–19).
- **Everything is code.** ServiceMonitor, PodMonitors, PrometheusRule and all three dashboards are YAML in Git, so the whole monitoring stack is rebuilt with `kubectl apply`.

# Next Steps

| Step | What | Why |
| --- | --- | --- |
| Model weights | Stage them in S3 (Run:ai Model Streamer, or an init-copy to NVMe) instead of Hugging Face on every start; see the image-pull and weights notes in Step 3 | Faster, repeatable vLLM starts without depending on Hugging Face |
| LLM-aware routing | Agent Router + `InferencePool`, or llm-d | Route by queue depth and KV cache, not just in-flight count |
| Auth + HTTPS | JWT validation in Envoy (`SecurityPolicy`) or Cognito at an ALB; TLS with ACM | Never expose an unauthenticated model API beyond a single IP |

# Clean Up

> **Important:** delete the **Gateways first**. The AWS Load Balancer Controller deletes the NLB only while it's running. If the cluster goes first, the NLB is orphaned, keeps billing, and blocks VPC deletion.

```bash
# 1. Stop the bypass URL (Ctrl-C), then remove Gateways → NLB is deleted by the controller
kubectl delete -f k8s/gateway/02-routes.yaml
envsubst '${MY_CIDR}' < k8s/gateway/01-gateways.yaml | kubectl delete -f -
aws elbv2 describe-load-balancers --region $AWS_REGION \
  --query "LoadBalancers[?contains(LoadBalancerName,'k8s-envoygat')].LoadBalancerName"   # wait until []

# 2. Monitoring: only if you keep the cluster (stop the Grafana / Prometheus port-forwards first)
for f in k8s/monitoring/0*.yaml; do kubectl delete -f $f; done   # dashboards, PodMonitors, rule, ServiceMonitor, DCGM Exporter
helm uninstall monitoring -n monitoring
kubectl delete namespace monitoring
kubectl get crd -o name | grep monitoring.coreos.com | xargs kubectl delete   # the chart leaves its CRDs behind

# 3. Controllers: only if you keep the cluster
helm uninstall eg -n envoy-gateway-system
helm uninstall aws-load-balancer-controller -n kube-system
helm uninstall nvdp -n nvidia-device-plugin

# 4. Workloads: only if you keep the cluster
kubectl delete namespace ai gateway

# 5. Add-on IAM, then the cluster (VPC, NAT, node groups, KMS key, OIDC provider)
aws cloudformation delete-stack --stack-name $CLUSTER-addons-iam --region $AWS_REGION
aws cloudformation wait stack-delete-complete --stack-name $CLUSTER-addons-iam --region $AWS_REGION
aws cloudformation delete-stack --stack-name $CLUSTER --region $AWS_REGION
aws cloudformation wait stack-delete-complete --stack-name $CLUSTER --region $AWS_REGION

# 6. Image repository
aws ecr delete-repository --repository-name chat-api --region $AWS_REGION --force
```

| Step | Removes | Why this order |
| --- | --- | --- |
| 1 | Gateways and routes | The NLB is deleted only while the Load Balancer Controller still runs |
| 2 | Monitoring *(only if you keep the cluster)* | Stops scraping before its targets disappear; removes the operator's CRDs, which `helm uninstall` keeps |
| 3 | Controllers *(only if you keep the cluster)* | Envoy Gateway, LB Controller, device plugin |
| 4 | Workloads *(only if you keep the cluster)* | vLLM, chat-api, Gateway namespace |
| 5 | CloudFormation stacks | Add-on IAM first, then VPC, cluster, node groups, KMS key |
| 6 | ECR repository | Not part of any stack |

Deleting everything? Run **steps 1, 5 and 6**. Deleting the cluster removes everything inside it, so steps 2–4 matter only when you keep the cluster and remove parts of it. Step 1 is never optional: the NLB is an AWS resource outside the cluster.

The KMS key isn't deleted at once: it's **scheduled for deletion after 7 days** (`PendingWindowInDays: 7`). It can't be used in that time and isn't charged; you can cancel the deletion if you need it back.

Finally, check **EC2 → Load Balancers**, **EC2 → Elastic IPs**, **EC2 → Volumes** and **VPC → NAT gateways** for leftovers.

# Why This Architecture

| Layer | Problem it solves | What breaks without it |
| --- | --- | --- |
| CloudFormation (cluster + IAM) | Repeatable, reviewable infrastructure | Click-ops drift; orphaned IAM; hard to rebuild |
| Separate system and GPU node groups + taint | GPUs are expensive | App/controller Pods steal GPU nodes |
| NVIDIA device plugin | Kubernetes can't see GPUs | GPU Pods stay `Pending` |
| vLLM | Efficient GPU serving | Low throughput; no batching; no OpenAI API |
| Readiness probes (vLLM, chat-api) | Traffic to loading models | Errors after every deploy/scale-up |
| chat-api tier | Business logic and key custody on CPU | Every caller holds the LLM key; GPU exposed |
| NLB (L4) | One stable, IP-restricted entry | No way in, or open to the internet |
| Envoy public-gw (L7) | Rate limits, timeouts, safe retries, routing | Floods burn GPU time; raw LLM API exposed |
| Envoy llm-gw (L7, internal) | Uneven LLM request cost | Connection-pinned load; one hot GPU while another idles |
| Outlier ejection + circuit breaker | A failing or overloaded replica | Errors keep hitting the bad replica; retry storms |
| 2 GPU replicas | Single point of failure for the model | One GPU or node loss = outage |
| PDB, multi-AZ spread | Voluntary disruptions, AZ loss | A node drain removes all app replicas |
| DCGM Exporter (GPU metrics) | Kubernetes can't see inside the GPU | An idle, overheating or failing GPU looks like a healthy node |
| Prometheus + GPU alert rules | Nobody watches dashboards all night | Hardware errors, a dead exporter or an idle $1/hour GPU go unnoticed |
| Grafana dashboards (GPU, vLLM, Envoy) | One view of hardware, workload and edge traffic | Capacity and latency questions need ad-hoc queries; "GPU 100% busy" gets misread as full |

# Troubleshooting

> **Tip:** debug in the order traffic flows: **NLB → Envoy public-gw → chat-api → Envoy llm-gw → vLLM → GPU**. The bypass URL and in-cluster Pods let you skip the outer layers.
>
> For monitoring, debug in the order metrics flow: **GPU → DCGM Exporter → Service → ServiceMonitor → Prometheus target → PromQL → Grafana panel / alert**. Check each stage before the next.

| Symptom | Likely cause / check |
| --- | --- |
| GPU Pod `Pending`: "Insufficient nvidia.com/gpu" | Device plugin not on that node yet, GPU taken by another Pod, or GPU node group at 0 |
| GPU Pod `Pending`: "untolerated taint" | Add the `nvidia.com/gpu` toleration |
| vLLM `ContainerCreating` for minutes | 9.2 GB image pull on a fresh node (normal); see image-pull improvements |
| chat-api `0/1 Ready` | `/readyz` can't reach the model: check `llm-gw` Pods, `llm-route` status, vLLM readiness |
| `Gateway` not `PROGRAMMED` | `kubectl -n gateway describe gateway <name>`; Envoy Gateway logs in `envoy-gateway-system` |
| HTTPRoute not `Accepted` | Namespace not allowed by `allowedRoutes`, wrong `parentRefs` namespace/name |
| Policy not `Accepted` | `targetRefs` must point to an HTTPRoute in the **same namespace** as the policy |
| `429` from the gateway | Envoy local rate limit (20 req/s per replica); raise it in `chat-policy` |
| `404` on `/v1/chat/completions` publicly | Intended: only `/v1/ask` and `/healthz` are routed on public-gw |
| NLB address exists but curl times out | Your IP changed (re-render `01-gateways.yaml` with the new `MY_CIDR`), targets unhealthy, or see Step 11 |
| LB Controller `AccessDenied` | Pod Identity association missing or wrong service account name; the `eks-pod-identity-agent` add-on must be running |
| GPU node group below desired count | `InsufficientInstanceCapacity` in the ASG activity: no spare GPU capacity in that AZ. Wait, use another instance type or AZ, or a capacity reservation |
| Stack delete stuck on VPC/subnets | Orphaned NLB/ENIs: delete the Gateways (or leftover LBs) first, then retry |

**Monitoring**

| Symptom | Likely cause / check |
| --- | --- |
| DCGM Exporter Pods `Pending` | Missing `nvidia.com/gpu` toleration or wrong `nodeSelector`; `kubectl -n monitoring describe pod -l app=dcgm-exporter` |
| Exporter `CrashLoopBackOff` | Driver not visible or missing `SYS_ADMIN`: `kubectl -n monitoring logs ds/dcgm-exporter` |
| Exporter runs but `/metrics` has no GPU lines | Problem is below Prometheus: driver, DCGM, GPU (`nvidia-smi` in a GPU Pod) |
| No `dcgm-exporter` target in Prometheus | ServiceMonitor selector vs Service labels, Service **port name** `metrics`, namespace; Prometheus Operator logs |
| Target `down` | Exporter Pod not ready or port wrong; Status → Targets shows the error |
| Query returns nothing | Old metric names: DCGM 4.9 uses `DCGM_FI_DEV_GPU_UTIL_RATIO`, `…_FB_USED_BYTES`; check the exporter's `/metrics` |
| GPU series have `exported_pod` instead of `pod` | `honorLabels: true` missing in the ServiceMonitor |
| No `pod` / `namespace` on GPU series | `/var/lib/kubelet/pod-resources` not mounted, or `DCGM_EXPORTER_KUBERNETES` not `true` |
| No vLLM target | The `llm` Service has no labels: use the PodMonitor on `app: llm`, port `http` |
| Dashboard doesn't appear in Grafana | ConfigMap needs label `grafana_dashboard: "1"`; check `kubectl -n monitoring logs deploy/monitoring-grafana -c grafana-sc-dashboard` |
| Grafana panel empty but Prometheus has data | Data source or `$node` / `$pod` / `$gateway` variable, time range, or a typo in the panel query |
| Alert rule not in Prometheus | Wait ~30 s after apply; then Prometheus Operator logs (invalid PromQL rejects the whole rule) |
| Alert fires but nobody is told | Alertmanager receiver is `null` by default; add an `AlertmanagerConfig` (email, Slack, PagerDuty, SNS) |
| `KubeCPUOvercommit` firing | Pod CPU requests wouldn't fit if one of 2 system nodes failed: add a node or lower requests |
| Client p50 looks impossibly low | 429s are rejected in < 1 ms; measure latency on forwarded requests (`envoy_cluster_upstream_rq_time` for the chat-route) |
| GPU `UUID` changed on the same node name | The instance was stopped and started on new hardware; group by `node` or `pod`, not `UUID` |
| `port-forward`: `address already in use` | Another local process uses that port; pick another local port (e.g. `19400:9400`) |
| Grafana / Prometheus page won't load | The `kubectl port-forward` stopped (sleep, network change); start it again |

# Glossary

Every term the guide uses, in plain language. On every page, the first use of a term is underlined with dots: hover or focus it for the same definition.

<div id="glossary"></div>
