package desktop

import (
	"fmt"

	"win95linux/internal/useracct"
)

// applyInstallAccounts writes the installer's account choices into a freshly
// extracted root filesystem at root. It is shared by the Linux installer and
// covered by unit tests on any platform.
func applyInstallAccounts(root string, acct installAccounts) error {
	store := useracct.New(root)
	for _, u := range acct.Users {
		if _, err := store.AddUser(u.Name, u.Password); err != nil {
			return fmt.Errorf("创建用户 %s 失败: %v", u.Name, err)
		}
	}
	rootPass := ""
	if acct.RootSet {
		rootPass = acct.RootPass
	}
	if err := store.SetPassword("root", rootPass); err != nil {
		return fmt.Errorf("设置 root 密码失败: %v", err)
	}
	if err := store.SetLoginEnabled(acct.Login); err != nil {
		return fmt.Errorf("写入登录设置失败: %v", err)
	}
	return nil
}
