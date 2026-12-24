# Terraform design (proposal, step 3)

`terraform apply` creates everything; `terraform destroy` removes everything. No Go on the user's laptop.
End users run only Terraform (and `aws eks update-kubeconfig`); no Makefile or other wrappers.

## AWS (terraform/)

| File | Resources |
| --- | --- |
| `versions.tf`, `providers.tf` | aws, kubernetes, helm, tls, random; `default_tags` = `project=eks-agent-benchmarking`, `auto-delete=never` |
| `vpc.tf` | `terraform-aws-modules/vpc`: own VPC `10.20.0.0/16` (the other cluster uses `10.0.0.0/16`), 2 AZs, 1 NAT gateway |
| `eks.tf` | `terraform-aws-modules/eks`: cluster `agent-bench`, API endpoint limited to your IP, access entry for the caller; VPC CNI with **network policy on**; EBS CSI, Pod Identity agent add-ons |
| `nodegroups.tf` | `system` (2 nodes), `gvisor` (benchmark nodes, taint `ate.dev/sandboxClass=gvisor:NoSchedule`, label `ate.dev/pool=gvisor`); later `microvm` (m8i, nested virtualization) and Auto Mode for the Nitro sandbox |
| `s3.tf` | Snapshot bucket: private, TLS-only, encrypted, `force_destroy` so `destroy` works |
| `iam.tf` | Pod Identity role for `ate-system/ate-api-server` and `ate-system/atelet`: S3 on that bucket only |
| `ecr.tf` | Repos for `agent-sim` and `loadgen` (`force_delete`) |
| `outputs.tf` | Cluster name, `aws eks update-kubeconfig` command, bucket name |

## Substrate v1.0.0 (terraform/substrate/, applied after the cluster)

Rendered from the pinned Substrate tree (`manifests/ate-install`) plus an EKS kustomize component (S3 with Pod
Identity, AL2023 image credential provider paths, atelet on worker nodes only, no GKE `PodMonitoring`; same changes
as the reviewed `eks-agent-substrate` component, credited). Images: `ghcr.io/agent-substrate/substrate:v1.0.0`.
Order: namespace → CRDs → SandboxConfig → pod-certificate controller → Postgres + roles Job → CA secret →
API server → controller → atelet → atenet → rollout checks.

## Database

Bundled in-cluster Postgres first (no private-network access from the laptop needed for the roles). RDS later if
wanted (needs the roles Job to read the master secret).

## Upgrades

Pin `substrate_version`. On a new Substrate release: re-render, diff against `ate-setup deploy`'s step list
(`cmd/ate-setup/internal/steps/deploy.go`), update the mapping above, test the full lifecycle.
