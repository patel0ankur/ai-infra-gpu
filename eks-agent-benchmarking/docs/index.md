---
sidebar_label: Benchmarking Agents on Amazon EKS
---

# Benchmarking Agents on Amazon EKS: Density and Cost

<!-- DRAFT. Fill with measured results only. -->

## What This Guide Covers

- **Understanding the Agent Benchmark Challenge** - Agents are stateful and mostly idle; why requests per second and TTFT are not enough
- **Key Metrics for Agents** - Sessions per node, wake-up latency, activations per second, state kept, cost per 1,000 sessions
- **Three Ways to Run Agents** - Pod per session, Pod per turn, and snapshot/resume with Agent Substrate
- **Sandbox Classes** - gVisor vs microVM (Kata, nested virtualization) vs AWS Nitro sandbox
- **Test Scenarios** - Idle-heavy chat sessions, bursty coding-agent sessions, a scale-out ladder
- **Results and Cost** - Measured capacity and $ per 1,000 sessions per hour for each mode
- **Resources** - Terraform, manifests, the load generator and the cost model
