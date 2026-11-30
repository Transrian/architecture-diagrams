# lumen-infra

Infrastructure of **Lumen Notes**, a note-taking web application (fictional).
Everything is deployed with Terraform in one AWS account, region eu-west-1.

- `terraform/network.tf`: VPC and subnets
- `terraform/edge.tf`: DNS, CDN, WAF, public load balancer
- `terraform/compute.tf`: ECS Fargate services and the bastion host
- `terraform/data.tf`: database, queue, buckets
- `terraform/security.tf`: security groups

Deploy: `terraform -chdir=terraform apply -var-file=prod.tfvars`.
The ops team reaches the admin UI from the office only (fixed IP range).
