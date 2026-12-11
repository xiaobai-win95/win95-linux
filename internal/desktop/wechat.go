package desktop

// WeChat has three independent installation routes plus an all-routes mode.
// Keeping the mapping pure makes the desktop dialog testable without
// starting an installer.
const (
	wechatRouteWine  = "wine"
	wechatRouteMusl  = "musl"
	wechatRouteArch  = "arch"
	wechatRouteAll   = "all"
	wechatRouteNone  = ""
	wechatRouteCount = 5
)

func wechatRouteForChoice(choice int) (string, bool) {
	switch choice {
	case 0:
		return wechatRouteWine, true
	case 1:
		return wechatRouteMusl, true
	case 2:
		return wechatRouteArch, true
	case 3:
		return wechatRouteAll, true
	default:
		return wechatRouteNone, false
	}
}

func wechatRoutes(route string) []string {
	switch route {
	case wechatRouteWine:
		return []string{wechatRouteWine}
	case wechatRouteMusl:
		return []string{wechatRouteMusl}
	case wechatRouteArch:
		return []string{wechatRouteArch}
	case wechatRouteAll:
		return []string{wechatRouteWine, wechatRouteMusl, wechatRouteArch}
	default:
		return nil
	}
}
