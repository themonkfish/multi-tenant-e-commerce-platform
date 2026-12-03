export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type PlatformDatabase = {
  public: {
    Tables: {
      platform_billing_records: {
        Row: {
          host_id: string;
          customer_id: string | null;
          subscription_id: string | null;
          status:
            | "none"
            | "trialing"
            | "active"
            | "past_due"
            | "unpaid"
            | "incomplete"
            | "incomplete_expired"
            | "paused"
            | "canceled";
          cancel_at_period_end: boolean;
          current_period_end: string | null;
          last_invoice_id: string | null;
          last_invoice_status:
            "draft" | "open" | "paid" | "uncollectible" | "void" | null;
          updated_at: string;
        };
        Insert: {
          host_id: string;
          customer_id?: string | null;
          subscription_id?: string | null;
          status:
            | "none"
            | "trialing"
            | "active"
            | "past_due"
            | "unpaid"
            | "incomplete"
            | "incomplete_expired"
            | "paused"
            | "canceled";
          cancel_at_period_end?: boolean;
          current_period_end?: string | null;
          last_invoice_id?: string | null;
          last_invoice_status?:
            "draft" | "open" | "paid" | "uncollectible" | "void" | null;
          updated_at: string;
        };
        Update: {
          host_id?: string;
          customer_id?: string | null;
          subscription_id?: string | null;
          status?:
            | "none"
            | "trialing"
            | "active"
            | "past_due"
            | "unpaid"
            | "incomplete"
            | "incomplete_expired"
            | "paused"
            | "canceled";
          cancel_at_period_end?: boolean;
          current_period_end?: string | null;
          last_invoice_id?: string | null;
          last_invoice_status?:
            "draft" | "open" | "paid" | "uncollectible" | "void" | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_state: {
        Row: {
          id: number;
          initialized: boolean;
          setup_token_hash: string | null;
          platform_domain: string | null;
          reserved_subdomains: string[];
          platform_settings: Json;
        };
        Insert: {
          id?: number;
          initialized?: boolean;
          setup_token_hash?: string | null;
          platform_domain?: string | null;
          reserved_subdomains?: string[];
          platform_settings?: Json;
        };
        Update: {
          initialized?: boolean;
          setup_token_hash?: string | null;
          platform_domain?: string | null;
          reserved_subdomains?: string[];
          platform_settings?: Json;
        };
        Relationships: [];
      };
      platform_super_admins: {
        Row: {
          id: string;
          email: string;
          password_hash: string;
          totp_secret_ciphertext: string;
          recovery_code_hashes: string[];
          created_at: string;
        };
        Insert: {
          id: string;
          email: string;
          password_hash: string;
          totp_secret_ciphertext: string;
          recovery_code_hashes?: string[];
          created_at: string;
        };
        Update: {
          recovery_code_hashes?: string[];
        };
        Relationships: [];
      };
      platform_audit_log: {
        Row: {
          id: string;
          actor_id: string;
          scope: unknown;
          action: string;
          resource_type: string;
          resource_id: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          actor_id: string;
          scope: unknown;
          action: string;
          resource_type: string;
          resource_id?: string | null;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_secret_vault: {
        Row: {
          ref: string;
          tenant_id: string | null;
          name: string;
          encrypted_value: string;
          created_at: string;
        };
        Insert: {
          ref: string;
          tenant_id?: string | null;
          name: string;
          encrypted_value: string;
          created_at: string;
        };
        Update: {
          tenant_id?: string | null;
          name?: string;
          encrypted_value?: string;
        };
        Relationships: [];
      };
      platform_rate_limits: {
        Row: {
          key_hash: string;
          count: number;
          reset_at: string;
        };
        Insert: {
          key_hash: string;
          count: number;
          reset_at: string;
        };
        Update: {
          count?: number;
          reset_at?: string;
        };
        Relationships: [];
      };
      platform_hosts: {
        Row: {
          id: string;
          slug: string;
          name: string;
          status: "pending" | "active" | "suspended";
          plan: string;
          limits: Json;
          branding: Json;
          support_contact: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          slug: string;
          name: string;
          status: "pending" | "active" | "suspended";
          plan: string;
          limits: Json;
          branding: Json;
          support_contact?: string | null;
          created_at: string;
          updated_at: string;
        };
        Update: {
          status?: "pending" | "active" | "suspended";
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_host_domains: {
        Row: {
          domain: string;
          host_id: string;
          created_at: string;
        };
        Insert: {
          domain: string;
          host_id: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_host_owners: {
        Row: {
          id: string;
          host_id: string;
          email: string;
          password_hash: string;
          created_at: string;
        };
        Insert: {
          id: string;
          host_id: string;
          email: string;
          password_hash: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_host_owner_invites: {
        Row: {
          id: string;
          host_id: string;
          email: string;
          token_hash: string;
          expires_at: string;
          created_at: string;
        };
        Insert: {
          id: string;
          host_id: string;
          email: string;
          token_hash: string;
          expires_at: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_host_staff: {
        Row: {
          id: string;
          host_id: string;
          email: string;
          password_hash: string;
          permissions: string[];
          active: boolean;
          created_at: string;
        };
        Insert: {
          id: string;
          host_id: string;
          email: string;
          password_hash: string;
          permissions: string[];
          active?: boolean;
          created_at: string;
        };
        Update: {
          password_hash?: string;
          permissions?: string[];
          active?: boolean;
        };
        Relationships: [];
      };
      platform_tenants: {
        Row: {
          id: string;
          host_id: string;
          slug: string;
          name: string;
          status: "pending" | "active" | "suspended";
          plan: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          host_id: string;
          slug: string;
          name: string;
          status: "pending" | "active" | "suspended";
          plan: string;
          created_at: string;
          updated_at: string;
        };
        Update: {
          status?: "pending" | "active" | "suspended";
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_tenant_domains: {
        Row: {
          domain: string;
          tenant_id: string;
          host_id: string;
          created_at: string;
        };
        Insert: {
          domain: string;
          tenant_id: string;
          host_id: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_tenant_storage_providers: {
        Row: {
          tenant_id: string;
          host_id: string;
          config: Json;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          host_id: string;
          config: Json;
          updated_at: string;
        };
        Update: {
          config?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_tenant_domain_claims: {
        Row: {
          domain: string;
          tenant_id: string;
          host_id: string;
          verification_token: string;
          created_at: string;
        };
        Insert: {
          domain: string;
          tenant_id: string;
          host_id: string;
          verification_token: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_tenant_owners: {
        Row: {
          id: string;
          tenant_id: string;
          host_id: string;
          email: string;
          password_hash: string;
          created_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          host_id: string;
          email: string;
          password_hash: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_tenant_staff: {
        Row: {
          id: string;
          tenant_id: string;
          host_id: string;
          email: string;
          password_hash: string;
          permissions: string[];
          active: boolean;
          created_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          host_id: string;
          email: string;
          password_hash: string;
          permissions: string[];
          active?: boolean;
          created_at: string;
        };
        Update: {
          password_hash?: string;
          permissions?: string[];
          active?: boolean;
        };
        Relationships: [];
      };
      platform_customers: {
        Row: {
          id: string;
          tenant_id: string;
          email: string;
          password_hash: string;
          created_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          email: string;
          password_hash: string;
          created_at: string;
        };
        Update: {
          password_hash?: string;
        };
        Relationships: [];
      };
      platform_customer_password_resets: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          token_hash: string;
          expires_at: string;
          created_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          customer_id: string;
          token_hash: string;
          expires_at: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_customer_orders: {
        Row: {
          id: string;
          tenant_id: string;
          customer_id: string;
          status:
            "Confirmed" | "Processing" | "Shipped" | "Delivered" | "Cancelled";
          created_at: string;
          items: Json;
          subtotal: number;
          shipping_amount: number;
          discount_code: string | null;
          discount_amount: number;
          tax_rate_basis_points: number;
          tax_amount: number;
          total: number;
          currency: string;
          item_count: number;
          payment_status:
            "pending" | "paid" | "failed" | "cod_due" | "refunded";
          payment_method:
            "stripe" | "razorpay" | "phonepe" | "cash_on_delivery";
          delivery_address: Json | null;
          payment_attempt: number;
          payment_session_id: string | null;
          payment_intent_id: string | null;
          refunded_amount: number;
          refund_ids: Json;
          fulfillment: Json | null;
          backend_sync_status:
            "not_configured" | "pending" | "synced" | "failed";
          backend_sync_error: string | null;
        };
        Insert: {
          id: string;
          tenant_id: string;
          customer_id: string;
          status:
            "Confirmed" | "Processing" | "Shipped" | "Delivered" | "Cancelled";
          created_at: string;
          items?: Json;
          subtotal?: number;
          shipping_amount?: number;
          discount_code?: string | null;
          discount_amount?: number;
          tax_rate_basis_points?: number;
          tax_amount?: number;
          total: number;
          currency: string;
          item_count: number;
          payment_status?:
            "pending" | "paid" | "failed" | "cod_due" | "refunded";
          payment_method?:
            "stripe" | "razorpay" | "phonepe" | "cash_on_delivery";
          delivery_address?: Json | null;
          payment_attempt?: number;
          payment_session_id?: string | null;
          payment_intent_id?: string | null;
          refunded_amount?: number;
          refund_ids?: Json;
          fulfillment?: Json | null;
          backend_sync_status?:
            "not_configured" | "pending" | "synced" | "failed";
          backend_sync_error?: string | null;
        };
        Update: {
          status?:
            "Confirmed" | "Processing" | "Shipped" | "Delivered" | "Cancelled";
          subtotal?: number;
          shipping_amount?: number;
          discount_code?: string | null;
          discount_amount?: number;
          tax_rate_basis_points?: number;
          tax_amount?: number;
          payment_status?:
            "pending" | "paid" | "failed" | "cod_due" | "refunded";
          payment_method?:
            "stripe" | "razorpay" | "phonepe" | "cash_on_delivery";
          delivery_address?: Json | null;
          payment_attempt?: number;
          payment_session_id?: string | null;
          payment_intent_id?: string | null;
          refunded_amount?: number;
          refund_ids?: Json;
          fulfillment?: Json | null;
          backend_sync_status?:
            "not_configured" | "pending" | "synced" | "failed";
          backend_sync_error?: string | null;
        };
        Relationships: [];
      };
      platform_product_reviews: {
        Row: {
          id: string;
          tenant_id: string;
          product_id: string;
          customer_id: string;
          rating: number;
          title: string;
          body: string;
          created_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          product_id: string;
          customer_id: string;
          rating: number;
          title: string;
          body: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_tenant_owner_invites: {
        Row: {
          id: string;
          tenant_id: string;
          host_id: string;
          email: string;
          token_hash: string;
          expires_at: string;
          created_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          host_id: string;
          email: string;
          token_hash: string;
          expires_at: string;
          created_at: string;
        };
        Update: never;
        Relationships: [];
      };
      platform_tenant_settings: {
        Row: {
          tenant_id: string;
          host_id: string;
          branding: Json;
          locale: Json;
          shipping: Json;
          tax: Json;
          discounts: Json;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          host_id: string;
          branding: Json;
          locale: Json;
          shipping?: Json;
          tax?: Json;
          discounts?: Json;
          updated_at: string;
        };
        Update: {
          branding?: Json;
          locale?: Json;
          shipping?: Json;
          tax?: Json;
          discounts?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_tenant_rest_connections: {
        Row: {
          tenant_id: string;
          host_id: string;
          base_url: string;
          api_version: string;
          auth_mode: "apiKey";
          api_key_ref: string;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          host_id: string;
          base_url: string;
          api_version: string;
          auth_mode?: "apiKey";
          api_key_ref: string;
          updated_at: string;
        };
        Update: {
          base_url?: string;
          api_version?: string;
          auth_mode?: "apiKey";
          api_key_ref?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_tenant_webhooks: {
        Row: {
          id: string;
          tenant_id: string;
          host_id: string;
          url: string;
          secret_ref: string;
          events: string[];
          active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          host_id: string;
          url: string;
          secret_ref: string;
          events: string[];
          active?: boolean;
          created_at: string;
          updated_at: string;
        };
        Update: {
          url?: string;
          secret_ref?: string;
          events?: string[];
          active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_tenant_webhook_deliveries: {
        Row: {
          id: string;
          tenant_id: string;
          host_id: string;
          webhook_id: string;
          event_type: string;
          payload: Json;
          status: "pending" | "succeeded" | "failed";
          attempts: number;
          last_status_code: number | null;
          last_error: string | null;
          next_retry_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          tenant_id: string;
          host_id: string;
          webhook_id: string;
          event_type: string;
          payload: Json;
          status: "pending" | "succeeded" | "failed";
          attempts?: number;
          last_status_code?: number | null;
          last_error?: string | null;
          next_retry_at?: string | null;
          created_at: string;
          updated_at: string;
        };
        Update: {
          status?: "pending" | "succeeded" | "failed";
          attempts?: number;
          last_status_code?: number | null;
          last_error?: string | null;
          next_retry_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_tenant_database_providers: {
        Row: {
          tenant_id: string;
          host_id: string;
          config: Json;
          updated_at: string;
        };
        Insert: {
          tenant_id: string;
          host_id: string;
          config: Json;
          updated_at: string;
        };
        Update: {
          config?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_platform_super_admin: {
        Args: {
          p_admin_id: string;
          p_admin_email: string;
          p_password_hash: string;
          p_totp_secret_ciphertext: string;
          p_recovery_code_hashes: string[];
          p_created_at: string;
          p_audit_id: string;
          p_audit_actor_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      reset_platform_super_admin_account: {
        Args: {
          p_admin_id: string;
          p_password_hash: string;
          p_totp_secret_ciphertext: string;
          p_recovery_code_hashes: string[];
          p_audit_id: string;
          p_audit_actor_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      delete_platform_super_admin: {
        Args: {
          p_admin_id: string;
          p_audit_id: string;
          p_audit_actor_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: "deleted" | "not_found" | "last_account";
      };
      claim_platform_bootstrap: {
        Args: {
          p_setup_token_hash: string;
          p_platform_domain: string;
          p_reserved_subdomains: string[];
          p_admin_id: string;
          p_admin_email: string;
          p_password_hash: string;
          p_totp_secret_ciphertext: string;
          p_created_at: string;
        };
        Returns: boolean;
      };
      claim_platform_bootstrap_with_settings: {
        Args: {
          p_setup_token_hash: string;
          p_platform_domain: string;
          p_reserved_subdomains: string[];
          p_platform_settings: Json;
          p_admin_id: string;
          p_admin_email: string;
          p_password_hash: string;
          p_totp_secret_ciphertext: string;
          p_created_at: string;
        };
        Returns: boolean;
      };
      finalize_platform_bootstrap: {
        Args: {
          p_setup_token_hash: string;
          p_admin_id: string;
          p_recovery_code_hashes: string[];
          p_audit_id: string;
          p_audit_actor_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      consume_platform_rate_limit: {
        Args: {
          p_key_hash: string;
          p_limit: number;
          p_window_ms: number;
          p_now: string;
        };
        Returns: boolean;
      };
      reserve_platform_discount_redemption: {
        Args: {
          p_tenant_id: string;
          p_order_id: string;
          p_code: string;
          p_now: string;
        };
        Returns: boolean;
      };
      release_platform_discount_redemption: {
        Args: { p_tenant_id: string; p_order_id: string };
        Returns: undefined;
      };
      commit_platform_discount_redemption: {
        Args: { p_tenant_id: string; p_order_id: string };
        Returns: undefined;
      };
      cancel_platform_discount_redemption: {
        Args: { p_tenant_id: string; p_order_id: string };
        Returns: undefined;
      };
      consume_platform_recovery_code: {
        Args: { p_admin_id: string; p_code_hash: string };
        Returns: boolean;
      };
      create_platform_host: {
        Args: {
          p_host_id: string;
          p_slug: string;
          p_name: string;
          p_status: string;
          p_plan: string;
          p_limits: Json;
          p_branding: Json;
          p_domains: string[];
          p_support_contact: string | null;
          p_created_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_host_status: {
        Args: {
          p_host_id: string;
          p_status: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_host: {
        Args: {
          p_host_id: string;
          p_slug: string;
          p_name: string;
          p_plan: string;
          p_max_tenants: number;
          p_max_custom_domains: number;
          p_domains: string[];
          p_support_contact: string | null;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      delete_platform_host: {
        Args: {
          p_host_id: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      create_platform_host_owner_invite: {
        Args: {
          p_invite_id: string;
          p_host_id: string;
          p_email: string;
          p_token_hash: string;
          p_expires_at: string;
          p_created_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      accept_platform_host_owner_invite: {
        Args: {
          p_token_hash: string;
          p_owner_id: string;
          p_password_hash: string;
          p_now: string;
          p_audit_id: string;
          p_audit_actor_id: string;
          p_audit_action: string;
          p_audit_created_at: string;
        };
        Returns: Json;
      };
      create_platform_tenant: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_slug: string;
          p_name: string;
          p_status: string;
          p_plan: string;
          p_domains: string[];
          p_created_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: string;
      };
      create_platform_tenant_domain_claim: {
        Args: {
          p_host_id: string;
          p_tenant_id: string;
          p_domain: string;
          p_verification_token: string;
          p_created_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_created_at: string;
        };
        Returns: string;
      };
      complete_platform_tenant_domain_claim: {
        Args: {
          p_host_id: string;
          p_tenant_id: string;
          p_domain: string;
          p_verification_token: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      remove_platform_tenant_domain: {
        Args: {
          p_host_id: string;
          p_tenant_id: string;
          p_domain: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_tenant_status: {
        Args: {
          p_host_id: string;
          p_tenant_id: string;
          p_status: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      delete_platform_tenant: {
        Args: {
          p_host_id: string;
          p_tenant_id: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_tenant: {
        Args: {
          p_host_id: string;
          p_tenant_id: string;
          p_name: string;
          p_plan: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_type: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      create_platform_tenant_owner_invite: {
        Args: {
          p_invite_id: string;
          p_tenant_id: string;
          p_host_id: string;
          p_email: string;
          p_token_hash: string;
          p_expires_at: string;
          p_created_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      accept_platform_tenant_owner_invite: {
        Args: {
          p_token_hash: string;
          p_owner_id: string;
          p_password_hash: string;
          p_now: string;
          p_audit_id: string;
          p_audit_actor_id: string;
          p_audit_action: string;
          p_audit_created_at: string;
        };
        Returns: Json;
      };
      update_platform_tenant_settings: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_branding: Json;
          p_locale: Json;
          p_shipping: Json;
          p_tax: Json;
          p_discounts: Json;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_tenant_rest_connection: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_base_url: string;
          p_api_version: string;
          p_api_key_ref: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_tenant_database_provider: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_config: Json;
          p_secret_ref: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      delete_platform_tenant_database_provider: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      update_platform_tenant_storage_provider: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_config: Json;
          p_secret_ref: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      delete_platform_tenant_storage_provider: {
        Args: {
          p_tenant_id: string;
          p_host_id: string;
          p_updated_at: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_resource_id: string | null;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
      mark_platform_customer_order_cod_collected: {
        Args: {
          p_tenant_id: string;
          p_order_id: string;
          p_actor_id: string;
          p_audit_id: string;
          p_audit_action: string;
          p_audit_created_at: string;
        };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
