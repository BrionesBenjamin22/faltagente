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
