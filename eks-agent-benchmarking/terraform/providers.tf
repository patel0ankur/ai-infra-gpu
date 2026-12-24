provider "aws" {
  region = var.region
  default_tags {
    tags = var.tags
  }
}

# This machine's public IP, used when api_allowed_cidrs is empty
data "http" "my_ip" {
  url = "https://checkip.amazonaws.com"
}

data "aws_caller_identity" "current" {}

locals {
  api_cidrs = length(var.api_allowed_cidrs) > 0 ? var.api_allowed_cidrs : ["${chomp(data.http.my_ip.response_body)}/32"]
}
