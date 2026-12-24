module "eks" {
  source  = "terraform-aws-modules/eks/aws"
  version = "~> 21.30"

  name               = var.name
  kubernetes_version = var.kubernetes_version

  vpc_id     = module.vpc.vpc_id
  subnet_ids = module.vpc.private_subnets

  # API reachable only from the allowed CIDRs (default: this machine); nodes use the private endpoint
  endpoint_public_access       = true
  endpoint_public_access_cidrs = local.api_cidrs
  endpoint_private_access      = true

  # The identity running Terraform gets cluster-admin through an EKS access entry
  enable_cluster_creator_admin_permissions = true

  # Pod Identity is used everywhere, so no IRSA OIDC provider. Short log retention for a test cluster.
  enable_irsa                            = false
  cloudwatch_log_group_retention_in_days = 7
  kms_key_deletion_window_in_days        = 7

  addons = {
    coredns                = {}
    kube-proxy             = {}
    eks-pod-identity-agent = { before_compute = true }
    vpc-cni = {
      before_compute = true
      # Substrate's NetworkPolicies only take effect if the CNI enforces them
      configuration_values = jsonencode({ enableNetworkPolicy = "true" })
    }
    aws-ebs-csi-driver = {
      pod_identity_association = [{
        role_arn        = aws_iam_role.ebs_csi.arn
        service_account = "ebs-csi-controller-sa"
      }]
    }
  }

  eks_managed_node_groups = {
    # Substrate control plane, Postgres, monitoring, load generator
    system = {
      iam_role_name  = "${var.name}-system-node"
      instance_types = [var.system_instance_type]
      ami_type       = "AL2023_x86_64_STANDARD"
      min_size       = var.system_nodes
      desired_size   = var.system_nodes
      max_size       = var.system_nodes + 1
      block_device_mappings = {
        root = {
          device_name = "/dev/xvda"
          ebs         = { volume_size = 100, volume_type = "gp3", encrypted = true, delete_on_termination = true }
        }
      }
      labels = {
        "ate.dev/pool"         = "system"
        "ate.dev/workloadType" = "ate-system-infra"
      }
    }

    # Benchmark nodes: Substrate gVisor workers (and modes A/B, with a matching toleration).
    # Worker Pods run as root with SYS_ADMIN/NET_ADMIN, so nothing else is scheduled here.
    gvisor = {
      iam_role_name  = "${var.name}-gvisor-node"
      instance_types = [var.gvisor_instance_type]
      ami_type       = "AL2023_x86_64_STANDARD"
      min_size       = 1
      desired_size   = var.gvisor_nodes
      max_size       = var.gvisor_nodes + 2
      block_device_mappings = {
        root = {
          device_name = "/dev/xvda"
          ebs         = { volume_size = 200, volume_type = "gp3", encrypted = true, delete_on_termination = true }
        }
      }
      labels = { "ate.dev/pool" = "gvisor" }
      taints = {
        sandbox = { key = "ate.dev/sandboxClass", value = "gvisor", effect = "NO_SCHEDULE" }
      }
    }
  }
}
