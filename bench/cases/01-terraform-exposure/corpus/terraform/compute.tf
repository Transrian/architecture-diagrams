resource "aws_ecs_cluster" "main" {
  name = "lumen"
}

locals {
  app_env = [
    { name = "DATABASE_HOST", value = aws_db_instance.main.address },
    { name = "JOBS_QUEUE_URL", value = aws_sqs_queue.jobs.url },
    { name = "UPLOADS_BUCKET", value = aws_s3_bucket.uploads.bucket },
  ]
}

# Public API behind the ALB (target group lumen-api, port 8080)
resource "aws_ecs_service" "api" {
  name            = "api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.api.arn
  desired_count   = 3
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.api.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = 8080
  }
}

# Admin UI, reachable only through the /admin/* rule restricted to the office range
resource "aws_ecs_service" "admin" {
  name            = "admin"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.admin.arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.api.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.admin.arn
    container_name   = "admin"
    container_port   = 8081
  }
}

# Background worker: consumes the jobs queue (exports, thumbnails), calls third-party
# APIs through the NAT gateway, reads and writes uploads.
resource "aws_ecs_service" "worker" {
  name            = "worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.worker.arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.worker.id]
  }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  container_definitions = jsonencode([{
    name         = "api"
    image        = "registry.example/lumen/api:1.14.2"
    portMappings = [{ containerPort = 8080 }]
    environment  = local.app_env
  }])
}

resource "aws_ecs_task_definition" "admin" {
  family                   = "admin"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  container_definitions = jsonencode([{
    name         = "admin"
    image        = "registry.example/lumen/admin:0.9.0"
    portMappings = [{ containerPort = 8081 }]
    environment  = local.app_env
  }])
}

resource "aws_ecs_task_definition" "worker" {
  family                   = "worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 2048
  container_definitions = jsonencode([{
    name        = "worker"
    image       = "registry.example/lumen/worker:1.14.2"
    environment = local.app_env
  }])
}

# Legacy bastion for database maintenance
resource "aws_instance" "bastion" {
  ami                         = "ami-0a1b2c3d4e5f60718"
  instance_type               = "t3.micro"
  subnet_id                   = aws_subnet.public[0].id
  associate_public_ip_address = true
  vpc_security_group_ids      = [aws_security_group.bastion.id]
  key_name                    = "ops-2023"
  tags                        = { Name = "lumen-bastion" }
}
