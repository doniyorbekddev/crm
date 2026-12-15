export interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
  /** Bosh sahifa kaliti; null — rol kalitidan avtomatik */
  homePage?: string | null;
  /** Menyuda yashiriladigan bandlar */
  hiddenNav?: string[];
  createdAt: string;
}

export interface RoleLayoutPayload {
  homePage: string | null;
  hiddenNav: string[];
}

export interface Permission {
  id: string;
  key: string;
  module: string;
  description: string;
}

export interface CreateRolePayload {
  key: string;
  name: string;
  description?: string;
  permissionKeys: string[];
}

export interface UpdateRolePayload {
  name: string;
  description?: string;
}
