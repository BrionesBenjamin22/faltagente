output "function_app_name" {
  value = azurerm_function_app_flex_consumption.runtime.name
}

output "function_app_id" {
  value = azurerm_function_app_flex_consumption.runtime.id
}

output "function_app_url" {
  value = "https://${azurerm_function_app_flex_consumption.runtime.default_hostname}"
}

output "key_vault_name" {
  value = azurerm_key_vault.runtime.name
}

output "runtime_storage_account_name" {
  value = azurerm_storage_account.runtime.name
}

output "runtime_identity_id" {
  value = azurerm_user_assigned_identity.runtime.id
}

output "required_secret_names" {
  value = values(local.secret_names)
}
