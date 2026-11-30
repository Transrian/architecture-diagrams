resource "aws_security_group" "alb" {
  name   = "lumen-alb"
  vpc_id = aws_vpc.main.id
  ingress {
    description = "HTTPS from anywhere (TODO: restrict to the CloudFront prefix list)"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "HTTP redirect"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["10.40.0.0/16"]
  }
}

resource "aws_security_group" "api" {
  name   = "lumen-api"
  vpc_id = aws_vpc.main.id
  ingress {
    description     = "From the ALB only"
    from_port       = 8080
    to_port         = 8081
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "worker" {
  name   = "lumen-worker"
  vpc_id = aws_vpc.main.id
  egress {
    description = "Third-party APIs through the NAT gateway, AWS APIs"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "bastion" {
  name   = "lumen-bastion"
  vpc_id = aws_vpc.main.id
  ingress {
    description = "SSH (temporary, opened during the 2023 migration)"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["10.40.20.0/23"]
  }
}

resource "aws_security_group" "db" {
  name   = "lumen-db"
  vpc_id = aws_vpc.main.id
  ingress {
    description     = "PostgreSQL from the API, admin, worker and bastion"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.api.id, aws_security_group.worker.id, aws_security_group.bastion.id]
  }
}
