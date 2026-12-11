export interface PanConfig {
  enabled: boolean;
  openlistUrl: string;
  openlistToken: string;
  hasOpenlistToken?: boolean;
  rootPath: string;
  timeoutSeconds?: number;
}

export interface AdminConfig {
  SiteConfig: {
    SiteName: string;
    Announcement: string;
    SearchDownstreamMaxPage: number;
    SiteInterfaceCacheTime: number;
    ImageProxy: string;
    DoubanProxy: string;
    DisableYellowFilter: boolean;
  };
  UserConfig: {
    AllowRegister: boolean;
    Users: {
      username: string;
      role: 'user' | 'admin' | 'owner';
      banned?: boolean;
      device_limit?: number; // 登录设备数量上限（0或缺省 = 不限制）
      allowPan?: boolean; // 私人网盘权限（owner/admin 默认有，user 需授权）
    }[];
  };
  SourceConfig: {
    key: string;
    name: string;
    api: string;
    detail?: string;
    from: 'config' | 'custom';
    disabled?: boolean;
  }[];
  CustomCategories: {
    name?: string;
    type: 'movie' | 'tv';
    query: string;
    from: 'config' | 'custom';
    disabled?: boolean;
  }[];
  PanConfig?: PanConfig;
}

export interface AdminConfigResult {
  Role: 'owner' | 'admin';
  Config: AdminConfig;
}
