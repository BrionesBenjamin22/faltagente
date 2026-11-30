# The storage account name is supplied through backend configuration at init.
terraform {
  backend "azurerm" {
    resource_group_name = "rg-desarrollo-cloud"
    container_name      = "tfstate"
    key                 = "bootstrap.tfstate"
    use_azuread_auth    = true
    use_cli             = true
  }
}
