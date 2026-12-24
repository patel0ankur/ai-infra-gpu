# Step 1: Agent Substrate code review (read only)

Source: `third_party/substrate`, tag **v1.0.0** (commit `b34fbee742906494b5eb4f1f36987176bf8770a4`, 2026-11-05), Apache-2.0.
Nothing was built, installed or run.

## 1. What it installs on the cluster (`manifests/ate-install/`)

| Component | Kind | Runs as | Notes |
| --- | --- | --- | --- |
| `ate-api-server` (+ `objectstore-plugin` sidecar) | Deployment + PDB, ClusterRole | non-root, caps dropped | gRPC control-plane API; needs **Postgres** |
| `ate-controller` | Deployment, ClusterRoleBinding | non-root | Reconciles `WorkerPool` |
| `atelet` (+ `objectstore-plugin` sidecar) | **DaemonSet** on worker nodes | **root**, caps `CHOWN DAC_OVERRIDE FOWNER FSETID` only, not privileged | hostPath `/var/lib/ate` (snapshots, image cache), kubelet plugin + device-plugin sockets, read-only `/dev` |
| `atenet-router` / `atenet-egress` | Deployments (Envoy) | non-root | Ingress router; egress gateway that injects credentials |
| `ate-idp-server` | Deployment | non-root | OIDC keys for actor JWTs |
| `pod-certificate-controller` | Deployment, ClusterRole | non-root | Polyfill signer for Kubernetes Pod Certificates (mTLS between components) |
| NetworkPolicies (8) | `ate-system` | | Default-deny; **only enforced if the CNI enforces NetworkPolicy** |
| `SandboxConfig gvisor-default`, ValidatingAdmissionPolicy | cluster-scoped | | Pins the gVisor release by URL + sha256 |

**Worker pods** (created by `ate-controller` from a `WorkerPool`): root, `privileged: false`,
`allowPrivilegeEscalation: false`, capabilities `NET_ADMIN SYS_ADMIN SETUID SETGID DAC_OVERRIDE FOWNER CHOWN NET_RAW SETFCAP`,
seccomp/AppArmor **Unconfined**. The project's own security doc lists this as "In Progress" (no user namespace yet).
→ Worker nodes must be dedicated to Substrate (taint `ate.dev/sandboxClass=<class>:NoSchedule`, which atelet already tolerates).

## 2. gVisor on the nodes: not needed

The `runsc` binary is **not** installed on the node. `SandboxConfig` downloads it at runtime from the public
`gs://gvisor` bucket (`releases/20261102.0`, amd64 and arm64), checks the sha256, and runs it inside the worker Pod.
So: **no custom AMI, no containerd shim, no RuntimeClass.** Plain EKS AL2023 nodes are enough; they need outbound
HTTPS (through the NAT gateway) to fetch it. This removes the ai-on-eks gVisor NodePool from our plan.

## 3. AWS permissions for the S3 snapshot store

`objectstore-plugin` with `ATE_STORAGE_BACKEND=s3` uses the AWS SDK default credential chain
(`config.LoadDefaultConfig`), so **EKS Pod Identity works**; no access keys. Calls used:
`GetObject PutObject HeadObject CopyObject DeleteObject ListObjectsV2` + multipart upload.

IAM policy for its two ServiceAccounts (`ate-api-server`, `atelet` in `ate-system`), scoped to one bucket:
`s3:GetObject s3:PutObject s3:DeleteObject s3:AbortMultipartUpload` on `arn:aws:s3:::<bucket>/*`,
`s3:ListBucket` on `arn:aws:s3:::<bucket>`.

## 4. GKE-only assumptions to change for EKS

| Where | GKE assumption | EKS change |
| --- | --- | --- |
| `atelet.yaml` image credential provider mounts | `/home/kubernetes/bin`, `/etc/srv/kubernetes/cri_auth_config.yaml` | AL2023: `/etc/eks/image-credential-provider/` (`ecr-credential-provider`, `config.json`) - patch with kustomize |
| `ate-otel-config.yaml` | `gke-managed-otel` collector | Our own OTel collector (or turn tracing off) |
| `atenet-router-monitoring.yaml` | `PodMonitoring` (GKE Managed Prometheus CRD) | `ServiceMonitor` for kube-prometheus-stack |
| `cloudsql/` overlay, `ate-setup` `gcloud`/`PROJECT_ID` | Cloud SQL, gcloud credentials | Bundled Postgres (`postgres/` overlay); kubeconfig from `aws eks update-kubeconfig` |
| Object storage | GCS by default | `ATE_STORAGE_BACKEND=s3`, bucket + Region env, Pod Identity |
| NetworkPolicy | GKE Dataplane V2 enforces it | Turn on **VPC CNI network policy** (`enableNetworkPolicy`) or the policies do nothing |
| `ComputeClass` node selection | GKE CRD | Node labels/taints on an EKS managed node group (or Karpenter) |

## 5. Images

The GitHub release assets are only `kubectl-ate` binaries, and the manifests use `ko://` references, but prebuilt
images for each release are published at **`ghcr.io/agent-substrate/substrate`** (used by the platform installer).
Building with ko into ECR is only needed for a fork.

## 6. Open questions for Step 2

- `ate-setup` vs plain `kustomize build | kubectl apply`: `ate-setup` has a kind profile and a GKE profile; we will
  likely write an EKS overlay in `kubernetes/substrate/` and apply it with kustomize so `terraform apply` stays the only step.
- amd64 or arm64 (Graviton) worker nodes: both gVisor builds exist; start amd64, try Graviton for cost later.

## 7. Correction (after finding csantanapr/eks-agent-substrate)

- MicroVM workers do **not** need bare metal: EC2 Intel 7th/8th-generation families (e.g. **m8i**) support nested
  virtualization through the launch template's `CpuOptions`, which gives `/dev/kvm`.
- EKS Auto Mode adds a third class, the **AWS Nitro sandbox** (RuntimeClass `isolated-sandbox`).
- The EKS changes in section 4 are already handled by that installer; we use it as the platform instead of writing our own.
