variable "subscription_id" {
  type = string
}

data "azurerm_resource_group" "existing" {
  name = "rg-desarrollo-cloud"
}

data "azurerm_client_config" "current" {}

locals {
  suffix = substr(sha256("${var.subscription_id}/rg-desarrollo-cloud/falta-gente/validation"), 0, 8)
  tags = {
    product     = "falta-gente"
    environment = "validation"
    managed_by  = "terraform"
  }
}

resource "azurerm_storage_account" "state" {
  name                            = "faltagentetf${local.suffix}"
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

  blob_properties {
    versioning_enabled = true
    delete_retention_policy {
      days = 30
    }
    container_delete_retention_policy {
      days = 30
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_role_assignment" "state_operator" {
  scope                = azurerm_storage_account.state.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_storage_container" "state" {
  name                  = "tfstate"
  storage_account_id    = azurerm_storage_account.state.id
  container_access_type = "private"
  depends_on            = [azurerm_role_assignment.state_operator]
  lifecycle {
    prevent_destroy = true
  }
}

output "state_storage_account_name" {
  value = azurerm_storage_account.state.name
}

output "state_container_name" {
  value = azurerm_storage_container.state.name
}

output "resource_group_id" {
  value = data.azurerm_resource_group.existing.id
}
