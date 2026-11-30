variable "subscription_id" {
  type = string
}

variable "frontend_origin" {
  type        = string
  description = "Exact HTTPS origin of the current Vercel frontend."
  validation {
    condition     = can(regex("^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.frontend_origin))
    error_message = "Use the exact current frontend HTTPS origin, without a path or wildcard."
  }
}

variable "push_enabled" {
  type        = bool
  default     = false
  description = "Reference the existing push credentials without adding a notification scheduler."
}

variable "email_from" {
  type        = string
  description = "Existing verified Brevo sender."
  validation {
    condition     = length(trimspace(var.email_from)) > 0
    error_message = "The verified sender is required."
  }
}

variable "budget_start_date" {
  type        = string
  description = "First day of the current billing month, UTC; supplied explicitly to avoid monthly drift."
  validation {
    condition     = can(regex("^[0-9]{4}-[0-9]{2}-01T00:00:00Z$", var.budget_start_date))
    error_message = "Use YYYY-MM-01T00:00:00Z."
  }
}

variable "application_enabled" {
  type    = bool
  default = false
}

variable "isolation_verified" {
  type        = bool
  default     = false
  description = "Set only after Key Vault references, isolated Neon branch and frontend origin have been checked."
}

variable "deployment_environment" {
  type        = string
  default     = "validation"
  description = "Operational role of the existing resources; names and state addresses remain unchanged."
  validation {
    condition     = contains(["validation", "production"], var.deployment_environment)
    error_message = "Choose validation or production explicitly."
  }
}

variable "production_target" {
  type = object({
    branch_id   = string
    endpoint_id = string
    database    = string
    verified    = bool
  })
  default     = null
  description = "Nonsecret Neon identity independently checked against the production project, branch and endpoint before planning. No connection strings."
  validation {
    condition = var.production_target == null ? true : (
      can(regex("^br-[a-z0-9-]+$", var.production_target.branch_id)) &&
      can(regex("^ep-[a-z0-9-]+$", var.production_target.endpoint_id)) &&
      can(regex("^[a-zA-Z0-9_-]+$", var.production_target.database))
    )
    error_message = "Production target requires a Neon branch ID, endpoint ID and database name."
  }
}

variable "render_suspended_verified" {
  type        = bool
  default     = false
  description = "Set only after independently checking that the production Render service is suspended and its scheduler has stopped."
}

variable "github_cd_service_principal_object_id" {
  type        = string
  default     = null
  description = "Object ID of the dedicated GitHub Actions OIDC service principal. Its federated credential is configured for this repository's protected production environment."
  validation {
    condition     = var.github_cd_service_principal_object_id == null ? true : can(regex("^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$", var.github_cd_service_principal_object_id))
    error_message = "Supply the OIDC service principal object UUID, not its client ID."
  }
}

variable "github_cd_secret_scope_ids" {
  type        = list(string)
  default     = []
  description = "Exact versionless Key Vault secret resource IDs for database-url and migration-check-database-url, limiting CI read access to those values."
  validation {
    condition     = length(var.github_cd_secret_scope_ids) == 0 || (length(var.github_cd_secret_scope_ids) == 2 && length(toset(var.github_cd_secret_scope_ids)) == 2)
    error_message = "Provide exactly two distinct secret resource IDs: database-url and migration-check-database-url."
  }
}
