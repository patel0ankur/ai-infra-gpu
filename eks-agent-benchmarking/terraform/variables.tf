variable "region" {
  description = "AWS Region"
  type        = string
  default     = "us-east-1"
}

variable "name" {
  description = "Cluster name; also the prefix of every resource name"
  type        = string
  default     = "agent-bench"
}

variable "kubernetes_version" {
  description = "EKS Kubernetes version"
  type        = string
  default     = "1.37"
}

variable "vpc_cidr" {
  description = "VPC address range (must not overlap other VPCs you may peer with)"
  type        = string
  default     = "10.20.0.0/16"
}

variable "azs" {
  description = "Availability Zones (two that offer the node instance types)"
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]
}

variable "api_allowed_cidrs" {
  description = "CIDRs allowed to reach the EKS API. Empty = only this machine's public IP"
  type        = list(string)
  default     = []
}

variable "system_instance_type" {
  description = "Instance type for the system node group (Substrate control plane, Postgres, monitoring)"
  type        = string
  default     = "m8i.xlarge"
}

variable "system_nodes" {
  description = "Number of system nodes"
  type        = number
  default     = 2
}

variable "gvisor_instance_type" {
  description = "Instance type for the benchmark (gVisor worker) nodes; the same type is used for every mode"
  type        = string
  default     = "m8i.2xlarge"
}

variable "gvisor_nodes" {
  description = "Number of benchmark (gVisor worker) nodes"
  type        = number
  default     = 2
}

variable "tags" {
  description = "Tags on every resource"
  type        = map(string)
  default = {
    project     = "eks-agent-benchmarking"
    auto-delete = "never"
  }
}
