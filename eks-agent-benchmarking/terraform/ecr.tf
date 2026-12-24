# Images for our benchmark agent and load generator (Substrate's own images come from ghcr.io)
resource "aws_ecr_repository" "repo" {
  for_each             = toset(["agent-sim", "loadgen"])
  name                 = "${var.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
  image_scanning_configuration {
    scan_on_push = true
  }
}
