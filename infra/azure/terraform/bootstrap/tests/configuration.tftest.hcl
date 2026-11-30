mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = {
      name = "rg-desarrollo-cloud"
      id   = "/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-desarrollo-cloud"
    }
  }
  mock_data "azurerm_client_config" {
    defaults = {
      object_id = "00000000-0000-0000-0000-000000000002"
    }
  }
}

variables {
  subscription_id = "00000000-0000-0000-0000-000000000001"
}

run "secure_remote_state" {
  command = plan
  assert {
    condition     = azurerm_storage_account.state.shared_access_key_enabled == false && azurerm_storage_account.state.default_to_oauth_authentication
    error_message = "State storage must require Microsoft Entra authentication."
  }
  assert {
    condition     = azurerm_storage_account.state.blob_properties[0].versioning_enabled && azurerm_storage_account.state.blob_properties[0].delete_retention_policy[0].days == 30
    error_message = "State must retain recoverable versions."
  }
  assert {
    condition     = azurerm_storage_container.state.name == "tfstate" && azurerm_storage_container.state.container_access_type == "private"
    error_message = "State container must be private."
  }
  assert {
    condition     = azurerm_storage_account.state.location == "brazilsouth" && startswith(azurerm_storage_account.state.name, "faltagentetf")
    error_message = "State storage must use the approved region and naming."
  }
  assert {
    condition     = azurerm_storage_account.state.https_traffic_only_enabled && azurerm_storage_account.state.min_tls_version == "TLS1_2" && !azurerm_storage_account.state.allow_nested_items_to_be_public && azurerm_storage_account.state.blob_properties[0].container_delete_retention_policy[0].days == 30
    error_message = "State access must use TLS and retain deleted containers for recovery."
  }
}
