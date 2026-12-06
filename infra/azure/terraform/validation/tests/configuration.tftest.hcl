mock_provider "azurerm" {
  mock_resource "azurerm_key_vault" {
    override_during = plan
    defaults = {
      id        = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud/providers/Microsoft.KeyVault/vaults/fg-val-kv-example"
      vault_uri = "https://fg-val-kv-example.vault.azure.net/"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      name = "rg-desarrollo-cloud"
      id   = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud"
    }
  }
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id = "00000000-0000-0000-0000-000000000002"
      object_id = "00000000-0000-0000-0000-000000000003"
    }
  }
}

mock_provider "azapi" {}

variables {
  subscription_id   = "00000000-0000-0000-0000-000000000001"
  frontend_origin   = "https://falta-gente.vercel.app"
  email_from        = "test@example.com"
  budget_start_date = "2026-11-01T00:00:00Z"
}

run "isolated_disabled_runtime" {
  command = plan
  assert {
    condition     = !azurerm_function_app_flex_consumption.runtime.enabled && azurerm_function_app_flex_consumption.runtime.https_only && !azurerm_function_app_flex_consumption.runtime.webdeploy_publish_basic_authentication_enabled
    error_message = "Initial deployment must be disabled, HTTPS-only and have no basic publishing credentials."
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.maximum_instance_count == 2 && azurerm_function_app_flex_consumption.runtime.instance_memory_in_mb == 2048 && azurerm_function_app_flex_consumption.runtime.http_concurrency == 4 && length(azurerm_function_app_flex_consumption.runtime.always_ready) == 0
    error_message = "Do not increase approved scale, memory, or concurrency limits."
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.runtime_name == "node" && azurerm_function_app_flex_consumption.runtime.runtime_version == "22" && azurerm_service_plan.runtime.sku_name == "FC1"
    error_message = "Runtime must use Node 22 on Flex Consumption."
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.storage_authentication_type == "UserAssignedIdentity" && !azurerm_storage_account.runtime.shared_access_key_enabled && azurerm_function_app_flex_consumption.runtime.identity[0].type == "UserAssigned"
    error_message = "Storage must use the assigned managed identity."
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.app_settings["DATABASE_CONNECTION_LIMIT"] == "3" && azurerm_function_app_flex_consumption.runtime.app_settings["CORS_ORIGINS"] == var.frontend_origin && azurerm_function_app_flex_consumption.runtime.app_settings["FRONTEND_URL"] == var.frontend_origin
    error_message = "Use the approved Prisma pool and exact frontend origin."
  }
  assert {
    condition     = toset(keys(local.secret_names)) == toset(["DATABASE_URL", "JWT_SECRET", "CSRF_SECRET", "BREVO_API_KEY", "NOTIFICATION_PROCESS_TOKEN"]) && azurerm_key_vault.runtime.rbac_authorization_enabled && azurerm_key_vault.runtime.purge_protection_enabled
    error_message = "Secrets must be external to Terraform and referenced from an RBAC Key Vault."
  }
  assert {
    condition = alltrue([
      for setting, secret in local.secret_names :
      azurerm_function_app_flex_consumption.runtime.app_settings[setting] == "@Microsoft.KeyVault(SecretUri=https://fg-val-kv-example.vault.azure.net/secrets/${secret}/)"
    ])
    error_message = "Every sensitive app setting must be a versionless Key Vault reference, never a secret value."
  }
  assert {
    condition     = azurerm_consumption_budget_resource_group.validation.amount == 5 && toset([for item in azurerm_consumption_budget_resource_group.validation.notification : item.threshold]) == toset([50, 80, 100]) && alltrue([for item in azurerm_consumption_budget_resource_group.validation.notification : contains(item.contact_roles, "Owner")])
    error_message = "Notify owners at 50, 80, and 100 percent of the approved monthly budget."
  }
  assert {
    condition     = azurerm_role_assignment.host_storage.role_definition_name == "Storage Blob Data Owner" && azurerm_role_assignment.secret_reader.role_definition_name == "Key Vault Secrets User" && azurerm_function_app_flex_consumption.runtime.app_settings["AzureWebJobsStorage__credential"] == "managedidentity" && azapi_update_resource.ftp_basic_auth.body.properties.allow == false
    error_message = "Host storage and Key Vault must use identity roles and FTP basic publishing must stay disabled."
  }
  assert {
    condition     = alltrue([for region in [azurerm_storage_account.runtime.location, azurerm_user_assigned_identity.runtime.location, azurerm_service_plan.runtime.location, azurerm_function_app_flex_consumption.runtime.location, azurerm_key_vault.runtime.location, azurerm_log_analytics_workspace.runtime.location, azurerm_application_insights.runtime.location] : region == "brazilsouth"])
    error_message = "All runtime resources must stay in Brazil South."
  }
}

run "reject_unverified_activation" {
  command = plan
  variables {
    application_enabled = true
  }
  expect_failures = [azurerm_function_app_flex_consumption.runtime]
}

run "reject_wildcard_origin" {
  command = plan
  variables {
    frontend_origin = "https://*.vercel.app"
  }
  expect_failures = [var.frontend_origin]
}

run "current_custom_frontend_origin" {
  command = plan
  variables {
    frontend_origin     = "https://app.example.com"
    isolation_verified  = true
    application_enabled = true
    push_enabled        = true
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.enabled && azurerm_function_app_flex_consumption.runtime.app_settings["FRONTEND_URL"] == "https://app.example.com" && toset(keys(local.secret_names)) == toset(["DATABASE_URL", "JWT_SECRET", "CSRF_SECRET", "BREVO_API_KEY", "NOTIFICATION_PROCESS_TOKEN", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"])
    error_message = "Existing frontend domains and push configuration must be preserved when explicitly enabled."
  }
}

run "reject_origin_with_path" {
  command = plan
  variables {
    frontend_origin = "https://falta-gente.vercel.app/login"
  }
  expect_failures = [var.frontend_origin]
}

run "reject_http_origin" {
  command = plan
  variables {
    frontend_origin = "http://falta-gente.vercel.app"
  }
  expect_failures = [var.frontend_origin]
}

run "reject_production_claiming_isolation" {
  command = plan
  variables {
    subscription_id        = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin        = "https://falta-gente-web.vercel.app"
    deployment_environment = "production"
    isolation_verified     = true
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = "ep-offline-production"
      database    = "neondb"
      verified    = true
    }
  }
  expect_failures = [azurerm_function_app_flex_consumption.runtime]
}

run "reject_production_without_target_verification" {
  command = plan
  variables {
    subscription_id        = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin        = "https://falta-gente-web.vercel.app"
    deployment_environment = "production"
  }
  expect_failures = [azurerm_function_app_flex_consumption.runtime]
}

run "reject_production_activation_without_render_stop" {
  command = plan
  variables {
    subscription_id        = "b138db92-852c-441e-b490-7166d40a191a"
    deployment_environment = "production"
    application_enabled    = true
    frontend_origin        = "https://falta-gente-web.vercel.app"
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = "ep-offline-production"
      database    = "neondb"
      verified    = true
    }
  }
  expect_failures = [azurerm_function_app_flex_consumption.runtime]
}

run "reject_incomplete_production_identity" {
  command = plan
  variables {
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = ""
      database    = "neondb"
      verified    = true
    }
  }
  expect_failures = [var.production_target]
}

run "reject_unknown_environment" {
  command = plan
  variables {
    deployment_environment = "staging"
  }
  expect_failures = [var.deployment_environment]
}

# The subscription UUID identifies the approved existing app; it is not a credential.
# All provider calls are mocked; these tests never access production or Neon.
run "production_disabled_preserves_resource_identity" {
  command = plan
  variables {
    subscription_id        = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin        = "https://falta-gente-web.vercel.app"
    deployment_environment = "production"
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = "ep-offline-production"
      database    = "neondb"
      verified    = true
    }
  }
  assert {
    condition     = !azurerm_function_app_flex_consumption.runtime.enabled && azurerm_function_app_flex_consumption.runtime.name == "falta-gente-val-88b74fe6" && azurerm_key_vault.runtime.name == "fg-val-kv-88b74fe6" && azurerm_storage_account.runtime.name == "faltagenteval88b74fe6"
    error_message = "Production conversion must preserve existing app, vault and storage identity while disabled."
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.tags.environment == "production" && azurerm_function_app_flex_consumption.runtime.maximum_instance_count == 2 && azurerm_function_app_flex_consumption.runtime.instance_memory_in_mb == 2048 && azurerm_function_app_flex_consumption.runtime.http_concurrency == 4 && azurerm_function_app_flex_consumption.runtime.app_settings["DATABASE_CONNECTION_LIMIT"] == "3"
    error_message = "Production must use truthful environment tags without expanding approved resource limits."
  }
}

run "github_cd_oidc_identity_has_scoped_roles" {
  command = plan
  override_resource {
    target          = azurerm_storage_account.runtime
    override_during = plan
    values          = { id = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud/providers/Microsoft.Storage/storageAccounts/example" }
  }
  override_resource {
    target          = azurerm_storage_container.packages
    override_during = plan
    values          = { resource_manager_id = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud/providers/Microsoft.Storage/storageAccounts/example/blobServices/default/containers/packages" }
  }
  variables {
    subscription_id                       = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin                       = "https://falta-gente-web.vercel.app"
    deployment_environment                = "production"
    github_cd_service_principal_object_id = "00000000-0000-0000-0000-000000000099"
    github_cd_secret_scope_ids = [
      "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud/providers/Microsoft.KeyVault/vaults/fg-val-kv-example/secrets/migration-check-database-url",
    ]
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = "ep-offline-production"
      database    = "neondb"
      verified    = true
    }
  }
  assert {
    condition = toset([for assignment in azurerm_role_assignment.github_cd : assignment.role_definition_name]) == toset([
      "Website Contributor", "Storage Blob Data Contributor", "Storage Blob Delegator", "Reader", "Key Vault Reader", "Monitoring Reader", "Key Vault Secrets User"
    ])
    error_message = "The OIDC identity must be limited to the Function App, package upload and metadata, metadata-only Key Vault read, monitoring, and the migration secret value."
  }
  assert {
    condition = length(azurerm_role_assignment.github_cd) == 8 && alltrue([
      for assignment in azurerm_role_assignment.github_cd : assignment.principal_id == "00000000-0000-0000-0000-000000000099"
    ])
    error_message = "Every least-privilege CD role assignment must target the dedicated service principal."
  }
  assert {
    condition     = azurerm_role_assignment.github_cd["key-vault-secret-metadata-reader"].scope == azurerm_key_vault.runtime.id && azurerm_role_assignment.github_cd["key-vault-secret-metadata-reader"].role_definition_name == "Key Vault Reader" && azurerm_role_assignment.github_cd["migration-secret-0"].scope == "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud/providers/Microsoft.KeyVault/vaults/fg-val-kv-example/secrets/migration-check-database-url"
    error_message = "Runtime database secret metadata stays value-free, and the only secret value scope is the explicit migration checker credential."
  }
  assert {
    condition     = azurerm_role_assignment.github_cd["package-storage"].scope == "${azurerm_storage_account.runtime.id}/blobServices/default/containers/packages" && azurerm_role_assignment.github_cd["package-storage-delegator"].scope == azurerm_storage_account.runtime.id && azurerm_role_assignment.github_cd["package-storage-delegator"].role_definition_name == "Storage Blob Delegator"
    error_message = "Package write/read is restricted to the private packages container and user-delegation SAS permission is scoped to the storage account."
  }
}

run "reject_github_cd_identity_without_secret_scopes" {
  command = plan
  variables {
    github_cd_service_principal_object_id = "00000000-0000-0000-0000-000000000099"
  }
  expect_failures = [terraform_data.github_cd_scope_guard]
}

run "production_activation_after_render_stop" {
  command = plan
  variables {
    subscription_id           = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin           = "https://falta-gente-web.vercel.app"
    deployment_environment    = "production"
    application_enabled       = true
    render_suspended_verified = true
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = "ep-offline-production"
      database    = "neondb"
      verified    = true
    }
  }
  assert {
    condition     = azurerm_function_app_flex_consumption.runtime.enabled
    error_message = "Production activation requires its own verified target and stopped Render scheduler, without an isolation claim."
  }
}

run "reject_known_isolated_branch_as_production" {
  command = plan
  variables {
    subscription_id        = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin        = "https://falta-gente-web.vercel.app"
    deployment_environment = "production"
    production_target = {
      branch_id   = "br-floral-brook-b6s0r9fg"
      endpoint_id = "ep-offline-production"
      database    = "neondb"
      verified    = true
    }
  }
  expect_failures = [azurerm_function_app_flex_consumption.runtime]
}

run "reject_known_isolated_endpoint_as_production" {
  command = plan
  variables {
    subscription_id        = "b138db92-852c-441e-b490-7166d40a191a"
    frontend_origin        = "https://falta-gente-web.vercel.app"
    deployment_environment = "production"
    production_target = {
      branch_id   = "br-offline-production"
      endpoint_id = "ep-raspy-dew-b664weuy"
      database    = "neondb"
      verified    = true
    }
  }
  expect_failures = [azurerm_function_app_flex_consumption.runtime]
}
