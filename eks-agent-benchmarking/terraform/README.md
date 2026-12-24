# terraform

AWS side of the benchmark (step 3a). Substrate's install is added next (step 3b).

| File | Creates |
| --- | --- |
| `vpc.tf` | VPC `10.20.0.0/16`, 2 AZs (us-east-1a/b), public + private /20 subnets, 1 NAT gateway |
| `eks.tf` | EKS `agent-bench` 1.37; API only from your IP; add-ons: CoreDNS, kube-proxy, VPC CNI (network policy on), Pod Identity agent, EBS CSI; node groups `system` (2 × m8i.xlarge, 100 GiB) and `gvisor` (2 × m8i.2xlarge, 200 GiB, tainted `ate.dev/sandboxClass=gvisor:NoSchedule`) |
| `s3.tf` | Snapshot bucket: private, encrypted, TLS only, emptied on destroy |
| `iam.tf` | Pod Identity roles: EBS CSI; Substrate snapshots (that bucket only) for `ate-system/ate-api-server` and `ate-system/atelet` |
| `ecr.tf` | `agent-bench/agent-sim`, `agent-bench/loadgen` |

State is local (`terraform.tfstate`, gitignored). Commands: see the Quick start in the top-level README.
