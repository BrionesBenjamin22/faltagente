terraform {
  required_version = "~> 1.15.0"
  backend "azurerm" {
    resource_group_name = "rg-desarrollo-cloud"
    container_name      = "tfstate"
    key                 = "validation.tfstate"
    use_azuread_auth    = true
    use_cli             = true
  }
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.81"
    }
    azapi = {
      source  = "Azure/azapi"
      version = "~> 2.8"
    }
  }
}

provider "azurerm" {
  features {}
  subscription_id                 = var.subscription_id
  storage_use_azuread             = true
  resource_provider_registrations = "none"
}

provider "azapi" {
  subscription_id = var.subscription_id
}
