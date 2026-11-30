resource "aws_db_subnet_group" "main" {
  name       = "lumen-data"
  subnet_ids = aws_subnet.data[*].id
}

resource "aws_db_instance" "main" {
  identifier             = "lumen-db"
  engine                 = "postgres"
  engine_version         = "16.3"
  instance_class         = "db.t4g.medium"
  allocated_storage      = 100
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false
  storage_encrypted      = true
  multi_az               = true
  username               = "lumen"
  manage_master_user_password = true
}

resource "aws_sqs_queue" "jobs" {
  name                       = "lumen-jobs"
  visibility_timeout_seconds = 300
  sqs_managed_sse_enabled    = true
}

# Single-page app bundle, served only through CloudFront (origin access control)
resource "aws_s3_bucket" "static" {
  bucket = "lumen-static-prod"
}

resource "aws_s3_bucket_public_access_block" "static" {
  bucket                  = aws_s3_bucket.static.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# User attachments. The API hands out presigned URLs; the worker generates thumbnails.
resource "aws_s3_bucket" "uploads" {
  bucket = "lumen-uploads-prod"
}

resource "aws_s3_bucket_public_access_block" "uploads" {
  bucket                  = aws_s3_bucket.uploads.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
