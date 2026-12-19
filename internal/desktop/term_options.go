package desktop

// termOptions selects what runs inside the pseudo terminal. An empty argv
// starts an interactive shell; otherwise argv runs as-is with the terminal as
// stdin/stdout/stderr, so scripts and prompts stay interactive.
type termOptions struct {
	argv []string
	cwd  string
	env  []string
	// user/home 由桌面会话传入，终端提示符与环境都以此为准。
	user string
	home string
	uid  int // 普通用户的 UID，>0 时以该身份启动 shell
	gid  int
}

// sessionEnv 返回当前会话用户对应的家目录和环境变量。
// 登录普通用户后，终端的 whoami / $USER / $HOME / PS1 都不能再是 root。
func sessionEnv(user, home string) (string, []string) {
	if home == "" {
		if user != "" && user != "root" {
			home = "/home/" + user
		} else {
			home = "/root"
		}
	}
	name := user
	if name == "" {
		name = "root"
	}
	// ESC 必须真实发出，\w / \$ 需保留给 shell 展开。
	ps1 := "\x1b[1;32m" + name + "@win95\x1b[0m:\x1b[1;34m\\w\x1b[0m\\$ "
	return home, []string{
		"HOME=" + home,
		"USER=" + name,
		"LOGNAME=" + name,
		"PS1=" + ps1,
	}
}

func sessionDefaultHome(home string) string {
	if home == "" {
		return "/root"
	}
	return home
}
