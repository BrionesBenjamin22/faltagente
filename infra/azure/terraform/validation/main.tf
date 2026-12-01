data "azurerm_resource_group" "existing" {
  name = "rg-desarrollo-cloud"
}

data "azurerm_client_config" "current" {}

locals {
  suffix = substr(sha256("${var.subscription_id}/rg-desarrollo-cloud/falta-gente/validation"), 0, 8)
  prefix = "falta-gente-val"
  tags = {
    product     = "falta-gente"
    environment = var.deployment_environment
    managed_by  = "terraform"
  }
  secret_names = merge({
    DATABASE_URL               = "database-url"
    JWT_SECRET                 = "jwt-secret"
    CSRF_SECRET                = "csrf-secret"
    BREVO_API_KEY              = "brevo-api-key"
    NOTIFICATION_PROCESS_TOKEN = "notification-process-token"
    }, var.push_enabled ? {
    VAPID_PUBLIC_KEY  = "vapid-public-key"
    VAPID_PRIVATE_KEY = "vapid-private-key"
    VAPID_SUBJECT     = "vapid-subject"
  } : {})
  github_cd_grants = var.github_cd_service_principal_object_id == null ? [] : concat(
    [
      {
        key   = "function-app"
        scope = azurerm_function_app_flex_consumption.runtime.id
        role  = "Website Contributor"
      },
      {
        key   = "package-storage"
        scope = "${azurerm_storage_account.runtime.id}/blobServices/default/containers/packages"
        role  = "Storage Blob Data Contributor"
      },
      {
        key   = "package-storage-delegator"
        scope = azurerm_storage_account.runtime.id
        role  = "Storage Blob Delegator"
      },
      {
        key   = "package-storage-reader"
        scope = azurerm_storage_account.runtime.id
        role  = "Reader"
      },
      {
        key   = "key-vault-resource-reader"
        scope = azurerm_key_vault.runtime.id
        role  = "Reader"
      },
      {
        key   = "key-vault-secret-metadata-reader"
        scope = azurerm_key_vault.runtime.id
        role  = "Key Vault Reader"
      },
      {
        key   = "monitoring"
        scope = azurerm_application_insights.runtime.id
        role  = "Monitoring Reader"
      },
    ],
    [for index, scope in var.github_cd_secret_scope_ids : {
      key   = "migration-secret-${index}"
      scope = scope
      role  = "Key Vault Secrets User"
    }]
  )
}

resource "terraform_data" "github_cd_scope_guard" {
  input = var.github_cd_secret_scope_ids
  lifecycle {
    precondition {
      condition = var.github_cd_service_principal_object_id == null ? length(var.github_cd_secret_scope_ids) == 0 : (
        var.deployment_environment == "production" && length(var.github_cd_secret_scope_ids) == 1 &&
        alltrue([for scope in var.github_cd_secret_scope_ids : startswith(scope, "${azurerm_key_vault.runtime.id}/secrets/")]) &&
        try(basename(var.github_cd_secret_scope_ids[0]), "") == "migration-check-database-url"
      )
      error_message = "CD identity is production-only and may read only the dedicated migration-check-database-url value at its exact secret scope."
    }
  }
}

resource "azurerm_user_assigned_identity" "runtime" {
  name                = "${local.prefix}-identity-${local.suffix}"
  resource_group_name = data.azurerm_resource_group.existing.name
  location            = "brazilsouth"
  tags                = local.tags
}

resource "azurerm_storage_account" "runtime" {
  name                            = "faltagenteval${local.suffix}"
  resource_group_name             = data.azurerm_resource_group.existing.name
  location                        = "brazilsouth"
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  https_traffic_only_enabled      = true
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true
  allow_nested_items_to_be_public = false
  tags                            = local.tags
}

resource "azurerm_role_assignment" "storage_operator" {
  scope                = azurerm_storage_account.runtime.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_storage_container" "packages" {
  name                  = "packages"
  storage_account_id    = azurerm_storage_account.runtime.id
  container_access_type = "private"
  depends_on            = [azurerm_role_assignment.storage_operator]
}

# Host storage and the Timer's singleton lease require this data-plane role.
resource "azurerm_role_assignment" "host_storage" {
  scope                = azurerm_storage_account.runtime.id
  role_definition_name = "Storage Blob Data Owner"
  principal_id         = azurerm_user_assigned_identity.runtime.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_key_vault" "runtime" {
  name                       = "fg-val-kv-${local.suffix}"
  resource_group_name        = data.azurerm_resource_group.existing.name
  location                   = "brazilsouth"
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = true
  soft_delete_retention_days = 30
  tags                       = local.tags
}

resource "azurerm_role_assignment" "secret_reader" {
  scope                = azurerm_key_vault.runtime.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.runtime.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "github_cd" {
  for_each             = { for grant in local.github_cd_grants : grant.key => grant }
  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = var.github_cd_service_principal_object_id
  principal_type       = "ServicePrincipal"
  depends_on           = [terraform_data.github_cd_scope_guard]
}

resource "azurerm_role_assignment" "secret_operator" {
  scope                = azurerm_key_vault.runtime.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_log_analytics_workspace" "runtime" {
  name                = "${local.prefix}-logs-${local.suffix}"
  resource_group_name = data.azurerm_resource_group.existing.name
  location            = "brazilsouth"
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.1
  tags                = local.tags
}

resource "azurerm_application_insights" "runtime" {
  name                 = "${local.prefix}-insights-${local.suffix}"
  resource_group_name  = data.azurerm_resource_group.existing.name
  location             = "brazilsouth"
  workspace_id         = azurerm_log_analytics_workspace.runtime.id
  application_type     = "Node.JS"
  retention_in_days    = 30
  daily_data_cap_in_gb = 0.1
  tags                 = local.tags
}

resource "azurerm_service_plan" "runtime" {
  name                = "${local.prefix}-plan-${local.suffix}"
  resource_group_name = data.azurerm_resource_group.existing.name
  location            = "brazilsouth"
  os_type             = "Linux"
  sku_name            = "FC1"
  tags                = local.tags
}

resource "azurerm_function_app_flex_consumption" "runtime" {
  name                                           = "${local.prefix}-${local.suffix}"
  resource_group_name                            = data.azurerm_resource_group.existing.name
  location                                       = "brazilsouth"
  service_plan_id                                = azurerm_service_plan.runtime.id
  enabled                                        = var.application_enabled
  https_only                                     = true
  webdeploy_publish_basic_authentication_enabled = false
  storage_container_type                         = "blobContainer"
  storage_container_endpoint                     = "${azurerm_storage_account.runtime.primary_blob_endpoint}${azurerm_storage_container.packages.name}"
  storage_authentication_type                    = "UserAssignedIdentity"
  storage_user_assigned_identity_id              = azurerm_user_assigned_identity.runtime.id
  runtime_name                                   = "node"
  runtime_version                                = "22"
  maximum_instance_count                         = 2
  instance_memory_in_mb                          = 2048
  http_concurrency                               = 4
  tags                                           = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.runtime.id]
  }

  app_settings = merge({
    NODE_ENV                         = "production"
    FALTA_GENTE_RUNTIME              = "azure-functions"
    DATABASE_CONNECTION_LIMIT        = "3"
    FRONTEND_URL                     = var.frontend_origin
    CORS_ORIGINS                     = var.frontend_origin
    EMAIL_FROM                       = var.email_from
    AzureWebJobsStorage__accountName = azurerm_storage_account.runtime.name
    AzureWebJobsStorage__credential  = "managedidentity"
    AzureWebJobsStorage__clientId    = azurerm_user_assigned_identity.runtime.client_id
    }, {
    for setting, secret in local.secret_names : setting => "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault.runtime.vault_uri}secrets/${secret}/)"
  })

  site_config {
    minimum_tls_version                    = "1.2"
    scm_minimum_tls_version                = "1.2"
    application_insights_connection_string = azurerm_application_insights.runtime.connection_string
    remote_debugging_enabled               = false
  }

  depends_on = [azurerm_role_assignment.host_storage, azurerm_role_assignment.secret_reader]

  lifecycle {
    precondition {
      condition     = var.deployment_environment != "validation" || !var.application_enabled || var.isolation_verified
      error_message = "Verify the isolated Neon branch, secret references and frontend origin before enabling validation Functions."
    }
    precondition {
      condition     = var.deployment_environment != "production" || !var.isolation_verified
      error_message = "Production must not be declared isolated; clear isolation_verified."
    }
    precondition {
      condition     = var.deployment_environment != "production" || try(var.production_target.verified, false)
      error_message = "Independently verify the production Neon branch, endpoint and database before planning production changes."
    }
    precondition {
      condition     = var.deployment_environment != "production" || try(var.production_target.branch_id != "br-floral-brook-b6s0r9fg" && var.production_target.endpoint_id != "ep-raspy-dew-b664weuy", false)
      error_message = "The known isolated Azure validation Neon branch and endpoint cannot be promoted by relabeling them as production."
    }
    precondition {
      condition     = var.deployment_environment != "production" || ("${local.prefix}-${local.suffix}" == "falta-gente-val-88b74fe6" && var.frontend_origin == "https://falta-gente-web.vercel.app")
      error_message = "Production must reuse the approved Function App and current Vercel origin."
    }
    precondition {
      condition     = var.deployment_environment != "production" || !var.application_enabled || var.render_suspended_verified
      error_message = "Suspend Render and verify its scheduler has stopped before enabling production Functions."
    }
  }
}

# AzureRM Flex does not yet expose keyVaultReferenceIdentity (upstream #28928).
resource "azapi_update_resource" "key_vault_identity" {
  type        = "Microsoft.Web/sites@2023-12-01"
  resource_id = azurerm_function_app_flex_consumption.runtime.id
  body = {
    properties = {
      keyVaultReferenceIdentity = azurerm_user_assigned_identity.runtime.id
    }
  }
}

resource "azapi_update_resource" "ftp_basic_auth" {
  type      = "Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01"
  parent_id = azurerm_function_app_flex_consumption.runtime.id
  name      = "ftp"
  body = {
    properties = {
      allow = false
    }
  }
}

resource "azurerm_consumption_budget_resource_group" "validation" {
  name              = "${local.prefix}-monthly"
  resource_group_id = data.azurerm_resource_group.existing.id
  amount            = 5
  time_grain        = "Monthly"
  time_period {
    start_date = var.budget_start_date
  }
  dynamic "notification" {
    for_each = toset([50, 80, 100])
    content {
      enabled        = true
      threshold      = notification.value
      operator       = "GreaterThanOrEqualTo"
      threshold_type = "Actual"
      contact_roles  = ["Owner"]
    }
  }
}
