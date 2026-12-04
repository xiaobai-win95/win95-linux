package hostinstaller

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var safeTag = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

func (a *App) beginOperation(kind, initialStage, messageKey string, cancelable bool) (*Operation, context.Context, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.operation != nil && !a.operation.Finished {
		return nil, nil, newAPIError(409, "operation_busy", "another installer operation is still running")
	}
	id, err := randomHex(12)
	if err != nil {
		return nil, nil, err
	}
	now := time.Now()
	op := &Operation{
		ID:         id,
		Kind:       kind,
		Stage:      initialStage,
		MessageKey: messageKey,
		StartedAt:  now,
		UpdatedAt:  now,
	}
	var ctx context.Context = a.context()
	var cancel context.CancelFunc
	if cancelable {
		ctx, cancel = context.WithCancel(a.context())
	}
	a.operation = op
	a.opCancel = cancel
	copied := *op
	return &copied, ctx, nil
}

func (a *App) updateOperation(id string, fn func(*Operation)) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.operation == nil || a.operation.ID != id {
		return false
	}
	fn(a.operation)
	a.operation.UpdatedAt = time.Now()
	return true
}

func (a *App) finishOperation(id, stage, messageKey string, ok bool, code, errMsg string) {
	a.updateOperation(id, func(op *Operation) {
		op.Stage = stage
		op.MessageKey = messageKey
		op.Finished = true
		op.OK = ok
		op.ErrorCode = code
		op.Error = errMsg
		if ok {
			op.Progress = 100
		}
	})
	a.mu.Lock()
	if a.operation != nil && a.operation.ID == id {
		a.opCancel = nil
	}
	a.mu.Unlock()
}

func (a *App) handleDownload(w http.ResponseWriter, r *http.Request) error {
	var body struct {
		Tag string `json:"tag"`
	}
	if err := decodeJSON(r, &body); err != nil {
		return newAPIError(400, "bad_request", "%v", err)
	}
	tag := strings.TrimSpace(body.Tag)
	if !safeTag.MatchString(tag) {
		return newAPIError(400, "bad_version", "invalid version tag")
	}
	a.mu.Lock()
	catalog := a.versions
	a.mu.Unlock()
	version, ok := versionByTag(catalog, tag)
	if !ok {
		ctx, cancel := context.WithTimeout(a.context(), 20*time.Second)
		defer cancel()
		fresh, err := fetchVersions(ctx, a.client, a.opts.Repo)
		if err != nil {
			return newAPIError(http.StatusBadGateway, "versions_failed", "%v", err)
		}
		a.mu.Lock()
		a.versions = fresh
		a.versionsFetched = time.Now()
		a.mu.Unlock()
		catalog = fresh
		version, ok = versionByTag(catalog, tag)
	}
	if !ok {
		return newAPIError(404, "version_not_found", "version %s was not found", tag)
	}
	if !version.Ready {
		return newAPIError(409, "version_unavailable", "version %s is missing a verified installer image (%s)", tag, version.BlockedCode)
	}
	op, ctx, err := a.beginOperation("download", "resolving", "op_resolving", true)
	if err != nil {
		return err
	}
	go a.runDownload(ctx, op.ID, version)
	writeJSON(w, http.StatusAccepted, op)
	return nil
}

func (a *App) handleDownloadCancel(w http.ResponseWriter, r *http.Request) error {
	a.mu.Lock()
	op := a.operation
	cancel := a.opCancel
	if op == nil || op.Finished || op.Kind != "download" {
		a.mu.Unlock()
		return newAPIError(409, "no_download", "there is no download to cancel")
	}
	id := op.ID
	a.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	a.updateOperation(id, func(op *Operation) {
		op.Stage = "cancelling"
		op.MessageKey = "op_cancelling"
	})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	return nil
}

func (a *App) runDownload(ctx context.Context, opID string, version VersionInfo) {
	stage := func(stage, key string, progress float64, done, total int64) {
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = stage
			op.MessageKey = key
			op.Progress = progress
			op.Done = done
			op.Total = total
		})
	}
	fail := func(code string, err error) {
		stageName := "failed"
		msgKey := "op_failed"
		if errors.Is(err, context.Canceled) {
			code = "cancelled"
			stageName = "cancelled"
			msgKey = "op_cancelled"
		}
		a.finishOperation(opID, stageName, msgKey, false, code, err.Error())
	}
	target, err := a.imagePathForTag(version.Tag)
	if err != nil {
		fail("image_path", err)
		return
	}
	stage("resolving", "op_resolving", 1, 0, 0)
	shaCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	expected, err := fetchImageSHA(shaCtx, a.client, version.ImageSHA)
	cancel()
	if err != nil {
		fail("sha_fetch_failed", err)
		return
	}
	if _, err := os.Lstat(target); err == nil {
		stage("verifying", "op_verifying", 2, 0, version.Image.Size)
		sum, size, err := hashFileProgress(ctx, target, func(done, total int64) {
			p := 2.0
			if total > 0 {
				p += float64(done) / float64(total) * 28
			}
			stage("verifying", "op_verifying", p, done, total)
		})
		if err == nil && sum == expected {
			a.setImage(&CacheImage{Tag: version.Tag, Path: target, Size: size, SHA256: sum, Verified: time.Now()})
			stage("ready", "op_ready", 100, size, size)
			a.finishOperation(opID, "ready", "op_ready", true, "", "")
			return
		}
		if ctx.Err() != nil {
			fail("cancelled", ctx.Err())
			return
		}
		if err := os.Remove(target); err != nil {
			fail("cache_cleanup_failed", err)
			return
		}
	}
	part := target + ".part"
	_ = os.Remove(part)
	stage("downloading", "op_downloading", 3, 0, version.Image.Size)
	f, err := os.OpenFile(part, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		fail("download_open_failed", err)
		return
	}
	removePart := true
	defer func() {
		if removePart {
			f.Close()
			_ = os.Remove(part)
		}
	}()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, version.Image.URL, nil)
	if err != nil {
		fail("download_request_failed", err)
		return
	}
	req.Header.Set("User-Agent", "Windows95LinuxInstaller")
	resp, err := a.client.Do(req)
	if err != nil {
		fail("download_failed", err)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		fail("download_failed", fmt.Errorf("image server returned HTTP %d", resp.StatusCode))
		return
	}
	h := sha256.New()
	buf := make([]byte, 1<<20)
	var done int64
	lastUpdate := time.Now()
	reader := io.Reader(resp.Body)
	if version.Image.Size > 0 {
		reader = io.LimitReader(resp.Body, version.Image.Size+1)
	}
	for {
		if err := ctx.Err(); err != nil {
			fail("cancelled", err)
			return
		}
		n, rerr := reader.Read(buf)
		if n > 0 {
			done += int64(n)
			if version.Image.Size > 0 && done > version.Image.Size {
				fail("download_too_large", errors.New("image download exceeded the advertised size"))
				return
			}
			if _, err := f.Write(buf[:n]); err != nil {
				fail("download_write_failed", err)
				return
			}
			_, _ = h.Write(buf[:n])
			if time.Since(lastUpdate) > 150*time.Millisecond {
				p := 3.0
				if version.Image.Size > 0 {
					p += float64(done) / float64(version.Image.Size) * 92
				}
				stage("downloading", "op_downloading", p, done, version.Image.Size)
				lastUpdate = time.Now()
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			fail("download_failed", rerr)
			return
		}
	}
	if err := f.Sync(); err != nil {
		fail("download_sync_failed", err)
		return
	}
	if err := f.Close(); err != nil {
		fail("download_close_failed", err)
		return
	}
	sum := hex.EncodeToString(h.Sum(nil))
	stage("verifying", "op_verifying", 97, done, done)
	if sum != expected {
		fail("sha_mismatch", fmt.Errorf("image SHA-256 mismatch: expected %s, got %s", expected, sum))
		return
	}
	if version.Image.Size > 0 && done != version.Image.Size {
		fail("size_mismatch", fmt.Errorf("image size mismatch: expected %d, got %d", version.Image.Size, done))
		return
	}
	if err := os.Rename(part, target); err != nil {
		fail("download_finalize_failed", err)
		return
	}
	removePart = false
	a.setImage(&CacheImage{Tag: version.Tag, Path: target, Size: done, SHA256: sum, Verified: time.Now()})
	stage("ready", "op_ready", 100, done, done)
	a.finishOperation(opID, "ready", "op_ready", true, "", "")
}

func (a *App) setImage(img *CacheImage) {
	a.mu.Lock()
	a.image = img
	a.mu.Unlock()
}

func (a *App) imagePathForTag(tag string) (string, error) {
	if !safeTag.MatchString(tag) {
		return "", fmt.Errorf("invalid version tag")
	}
	return filepath.Join(a.imageDir, "win95-installer-"+tag+".img"), nil
}

func versionByTag(catalog VersionCatalog, tag string) (VersionInfo, bool) {
	for _, v := range catalog.Versions {
		if v.Tag == tag {
			return v, true
		}
	}
	return VersionInfo{}, false
}

func hashFileProgress(ctx context.Context, path string, progress func(done, total int64)) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return "", 0, err
	}
	if !st.Mode().IsRegular() {
		return "", 0, fmt.Errorf("image cache entry is not a regular file")
	}
	h := sha256.New()
	if err := copyHash(ctx, f, h, io.Discard, st.Size(), progress); err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), st.Size(), nil
}

func copyHash(ctx context.Context, src io.Reader, h hash.Hash, dst io.Writer, total int64, progress func(done, total int64)) error {
	buf := make([]byte, 1<<20)
	var done int64
	last := time.Now()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := src.Read(buf)
		if n > 0 {
			if _, werr := h.Write(buf[:n]); werr != nil {
				return werr
			}
			if dst != io.Discard {
				if _, werr := dst.Write(buf[:n]); werr != nil {
					return werr
				}
			}
			done += int64(n)
			if progress != nil && time.Since(last) > 150*time.Millisecond {
				progress(done, total)
				last = time.Now()
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
	}
	if progress != nil {
		progress(done, total)
	}
	if total >= 0 && done != total {
		return fmt.Errorf("file size changed while reading")
	}
	return nil
}

func (a *App) handleInstallPrepare(w http.ResponseWriter, r *http.Request) error {
	var body PrepareRequest
	if err := decodeJSON(r, &body); err != nil {
		return newAPIError(400, "bad_request", "%v", err)
	}
	if !a.host.Supported {
		return newAPIError(409, "host_unsupported", "this computer cannot install Windows 95 Linux with the current image")
	}
	a.mu.Lock()
	image := a.image
	a.mu.Unlock()
	if image == nil {
		return newAPIError(409, "image_not_ready", "download and verify the installer image first")
	}
	disks, err := a.enumerateDisks()
	if err != nil {
		return newAPIError(500, "disks_failed", "%v", err)
	}
	target, ok := findDisk(disks, body.DiskID)
	if !ok {
		return newAPIError(409, "disk_missing", "the selected disk is no longer connected")
	}
	if target.Fingerprint != body.Fingerprint {
		return newAPIError(409, "disk_changed", "the selected disk changed after it was scanned")
	}
	if target.BlockedCode != "" {
		return newAPIError(409, target.BlockedCode, "the selected disk cannot be used as an installation target")
	}
	if target.Size < uint64(image.Size) {
		return newAPIError(409, "disk_too_small", "the target disk must be large enough to hold the installer image")
	}
	mode := strings.ToLower(strings.TrimSpace(body.BackupMode))
	switch mode {
	case "none", "raw", "files":
	case "":
		if target.HasData {
			return newAPIError(400, "backup_required_choice", "choose how to handle the existing data")
		}
		mode = "none"
	default:
		return newAPIError(400, "bad_backup_mode", "unknown backup mode")
	}
	if !target.HasData && mode != "none" {
		return newAPIError(400, "backup_not_needed", "the selected disk contains no files to back up")
	}
	var backupDisk *Disk
	var warnings []string
	if mode != "none" {
		bd, ok := findDisk(disks, body.BackupDiskID)
		if !ok {
			return newAPIError(400, "backup_disk_missing", "choose a connected backup disk")
		}
		if bd.ID == target.ID {
			return newAPIError(400, "backup_same_disk", "the backup disk must be different from the target disk")
		}
		if bd.BackupMount == "" || bd.BackupFree == 0 {
			return newAPIError(409, "backup_no_writable", "the backup disk has no writable mounted volume")
		}
		needed := uint64(256 << 20)
		if mode == "raw" {
			if target.Size > ^uint64(0)-needed {
				return newAPIError(400, "backup_too_large", "target disk size is not representable")
			}
			needed += target.Size
		} else {
			var used uint64
			for _, v := range target.Volumes {
				if v.MountPoint != "" && !v.ReadOnly && v.Used > 0 {
					used += v.Used
				}
			}
			if used == 0 {
				return newAPIError(409, "file_backup_unavailable", "no mounted writable volume is available for file backup")
			}
			needed += used
		}
		if bd.BackupFree < needed {
			return newAPIError(409, "backup_space", "the backup disk does not have enough free space")
		}
		backupDisk = &bd
	}
	if !target.HasData {
		warnings = append(warnings, "empty_disk")
	} else if mode == "none" {
		warnings = append(warnings, "no_backup_selected")
	}
	if mode == "files" {
		warnings = append(warnings, "file_backup_not_bootable")
	}
	if uint64(image.Size) < target.Size {
		warnings = append(warnings, "partition_will_expand")
	}
	if target.Internal {
		warnings = append(warnings, "internal_disk")
	}
	if backupDisk != nil && backupDisk.System {
		warnings = append(warnings, "backup_on_system_disk")
	}
	if !a.host.Admin && !a.opts.DryRun {
		warnings = append(warnings, "admin_prompt")
	}
	nonce, err := randomHex(24)
	if err != nil {
		return newAPIError(500, "nonce_failed", "%v", err)
	}
	suffix := target.Fingerprint
	if len(suffix) > 6 {
		suffix = suffix[len(suffix)-6:]
	}
	phrase := "ERASE-" + strings.ToUpper(suffix)
	pending := &pendingInstall{
		nonce:        nonce,
		phrase:       phrase,
		versionTag:   image.Tag,
		diskID:       target.ID,
		fingerprint:  target.Fingerprint,
		backupMode:   mode,
		backupDiskID: body.BackupDiskID,
		backupMount:  "",
		expires:      time.Now().Add(10 * time.Minute),
	}
	if backupDisk != nil {
		pending.backupDiskID = backupDisk.ID
		pending.backupMount = backupDisk.BackupMount
		pending.backupFingerprint = backupDisk.Fingerprint
	}
	a.mu.Lock()
	a.pending = pending
	a.mu.Unlock()
	resp := PrepareResponse{
		Nonce:          nonce,
		ExpectedPhrase: phrase,
		Disk:           target,
		BackupDisk:     backupDisk,
		Warnings:       warnings,
		NeedBackup:     target.HasData,
	}
	writeJSON(w, http.StatusOK, resp)
	return nil
}

func (a *App) handleInstallStart(w http.ResponseWriter, r *http.Request) error {
	var body InstallRequest
	if err := decodeJSON(r, &body); err != nil {
		return newAPIError(400, "bad_request", "%v", err)
	}
	a.mu.Lock()
	pending := a.pending
	image := a.image
	a.mu.Unlock()
	if pending == nil || pending.nonce != body.Nonce {
		return newAPIError(409, "confirmation_expired", "the confirmation has expired; review the disk again")
	}
	if time.Now().After(pending.expires) {
		a.mu.Lock()
		a.pending = nil
		a.mu.Unlock()
		return newAPIError(409, "confirmation_expired", "the confirmation has expired; review the disk again")
	}
	if !strings.EqualFold(strings.TrimSpace(body.Confirm), pending.phrase) {
		return newAPIError(400, "phrase_mismatch", "type the exact erase confirmation phrase")
	}
	if image == nil || image.Tag != pending.versionTag {
		return newAPIError(409, "image_not_ready", "the verified installer image is no longer available")
	}
	disks, err := a.enumerateDisks()
	if err != nil {
		return newAPIError(500, "disks_failed", "%v", err)
	}
	target, ok := findDisk(disks, pending.diskID)
	if !ok || target.Fingerprint != pending.fingerprint {
		return newAPIError(409, "disk_changed", "the selected disk changed after confirmation")
	}
	if target.BlockedCode != "" {
		return newAPIError(409, target.BlockedCode, "the selected disk can no longer be used")
	}
	if pending.backupMode != "none" {
		bd, ok := findDisk(disks, pending.backupDiskID)
		if !ok || bd.Fingerprint != pending.backupFingerprint || bd.BackupMount != pending.backupMount {
			return newAPIError(409, "backup_disk_changed", "the backup disk changed after confirmation")
		}
	}
	op, _, err := a.beginOperation("install", "preparing", "op_preparing", false)
	if err != nil {
		return err
	}
	pendingCopy := *pending
	a.mu.Lock()
	a.pending = nil
	a.mu.Unlock()
	go a.runInstall(op.ID, pendingCopy, *image)
	writeJSON(w, http.StatusAccepted, op)
	return nil
}

func (a *App) runInstall(opID string, pending pendingInstall, image CacheImage) {
	update := func(stage, key string, progress float64) {
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = stage
			op.MessageKey = key
			op.Progress = progress
		})
	}
	fail := func(code string, err error) {
		a.finishOperation(opID, "failed", "op_failed", false, code, err.Error())
	}
	update("verifying_image", "op_verifying", 2)
	if err := validateCachedImage(&image, a.imageDir); err != nil {
		fail("image_invalid", err)
		return
	}
	if err := verifyImageSHA(a.context(), &image, func(done, total int64) {
		p := 2.0
		if total > 0 {
			p += float64(done) / float64(total) * 6
		}
		update("verifying_image", "op_verifying", p)
	}); err != nil {
		fail("image_sha_mismatch", err)
		return
	}
	disks, err := a.enumerateDisks()
	if err != nil {
		fail("disks_failed", err)
		return
	}
	target, ok := findDisk(disks, pending.diskID)
	if !ok || target.Fingerprint != pending.fingerprint || target.BlockedCode != "" {
		fail("disk_changed", errors.New("the selected disk changed before installation"))
		return
	}
	var backupDisk *Disk
	if pending.backupMode != "none" {
		bd, ok := findDisk(disks, pending.backupDiskID)
		if !ok || bd.Fingerprint != pending.backupFingerprint {
			fail("backup_disk_changed", errors.New("the backup disk changed before installation"))
			return
		}
		backupDisk = &bd
	}
	plan := HelperPlan{
		Format:           1,
		Operation:        "install",
		Version:          a.opts.Version,
		Disk:             target,
		DiskFingerprint:  target.Fingerprint,
		ImagePath:        image.Path,
		ImageSize:        image.Size,
		ImageSHA256:      image.SHA256,
		BackupMode:       pending.backupMode,
		BackupDisk:       backupDisk,
		BackupMount:      pending.backupMount,
		DataAcknowledged: true,
		CreatedAt:        time.Now().UTC(),
	}
	planDir, err := os.MkdirTemp(a.plansDir, "install-")
	if err != nil {
		fail("plan_failed", err)
		return
	}
	plan.StatusPath = filepath.Join(planDir, "status.json")
	plan.LogPath = filepath.Join(planDir, "helper.log")
	plan.OwnerUID = currentUID()
	plan.OwnerGID = currentGID()
	planPath := filepath.Join(planDir, "plan.json")
	data, err := json.MarshalIndent(plan, "", "  ")
	if err != nil {
		fail("plan_failed", err)
		return
	}
	if err := os.WriteFile(planPath, data, 0o600); err != nil {
		fail("plan_failed", err)
		return
	}
	if a.opts.DryRun {
		a.simulateInstall(opID)
		return
	}
	update("authorizing", "op_authorizing", 8)
	exe, err := os.Executable()
	if err != nil {
		fail("helper_missing", err)
		return
	}
	done := make(chan error, 1)
	go func() {
		done <- runPrivilegedHelper(exe, planPath, plan.LogPath)
	}()
	ticker := time.NewTicker(300 * time.Millisecond)
	defer ticker.Stop()
	var lastStatus helperStatus
	for {
		select {
		case err := <-done:
			if st, rerr := readHelperStatus(plan.StatusPath); rerr == nil {
				lastStatus = st
				a.applyHelperStatus(opID, st)
			}
			if err != nil {
				if lastStatus.Finished && !lastStatus.OK {
					a.updateOperation(opID, func(op *Operation) {
						op.BackupPath = lastStatus.BackupPath
						op.Warnings = append([]string(nil), lastStatus.Warnings...)
					})
					fail(lastStatus.ErrorCode, errors.New(lastStatus.Error))
				} else if lastStatus.Finished && lastStatus.OK {
					a.finishInstallSuccess(opID, lastStatus, plan)
				} else {
					fail("authorization_failed", fmt.Errorf("administrator helper could not run: %w", err))
				}
				return
			}
			if !lastStatus.Finished {
				fail("helper_no_result", errors.New("administrator helper exited without reporting a result"))
				return
			}
			if !lastStatus.OK {
				fail(lastStatus.ErrorCode, errors.New(lastStatus.Error))
				return
			}
			a.finishInstallSuccess(opID, lastStatus, plan)
			return
		case <-ticker.C:
			if st, err := readHelperStatus(plan.StatusPath); err == nil {
				lastStatus = st
				a.applyHelperStatus(opID, st)
			}
		}
	}
}

func (a *App) applyHelperStatus(opID string, st helperStatus) {
	if st.Finished {
		return
	}
	switch st.Stage {
	case "preflight":
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "preflight"
			op.MessageKey = "op_preflight"
			op.Progress = 4
		})
	case "verify_image":
		p := 4.0
		if st.Total > 0 {
			p += float64(st.Done) / float64(st.Total) * 4
		}
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "verify_image"
			op.MessageKey = "op_verifying"
			op.Progress = p
		})
	case "backup":
		p := 9.0
		if st.Total > 0 {
			p += float64(st.Done) / float64(st.Total) * 21
		}
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "backup"
			op.MessageKey = "op_backup"
			op.Progress = p
		})
	case "unmount":
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "unmount"
			op.MessageKey = "op_unmounting"
			op.Progress = 31
		})
	case "write":
		p := 33.0
		if st.Total > 0 {
			p += float64(st.Done) / float64(st.Total) * 47
		}
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "write"
			op.MessageKey = "op_writing"
			op.Progress = p
		})
	case "readback":
		p := 80.0
		if st.Total > 0 {
			p += float64(st.Done) / float64(st.Total) * 16
		}
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "readback"
			op.MessageKey = "op_verifying_write"
			op.Progress = p
		})
	case "gpt":
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "gpt"
			op.MessageKey = "op_finalizing"
			op.Progress = 97
		})
	case "sync":
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "sync"
			op.MessageKey = "op_finalizing"
			op.Progress = 99
		})
	case "done":
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = "done"
			op.MessageKey = "op_done"
			op.Progress = 100
		})
	}
}

func (a *App) finishInstallSuccess(opID string, st helperStatus, plan HelperPlan) {
	a.updateOperation(opID, func(op *Operation) {
		op.BackupPath = st.BackupPath
		op.TargetDisk = plan.Disk.Name
		op.Warnings = append([]string(nil), st.Warnings...)
	})
	a.finishOperation(opID, "done", "op_done", true, "", "")
}

func (a *App) simulateInstall(opID string) {
	steps := []struct {
		stage string
		key   string
		p     float64
		delay time.Duration
	}{
		{"backup", "op_backup", 12, 700 * time.Millisecond},
		{"backup", "op_backup", 28, 700 * time.Millisecond},
		{"unmount", "op_unmounting", 34, 400 * time.Millisecond},
		{"write", "op_writing", 55, 900 * time.Millisecond},
		{"write", "op_writing", 78, 900 * time.Millisecond},
		{"readback", "op_verifying_write", 88, 900 * time.Millisecond},
		{"gpt", "op_finalizing", 96, 500 * time.Millisecond},
		{"done", "op_done", 100, 300 * time.Millisecond},
	}
	for _, step := range steps {
		time.Sleep(step.delay)
		a.updateOperation(opID, func(op *Operation) {
			op.Stage = step.stage
			op.MessageKey = step.key
			op.Progress = step.p
		})
	}
	a.finishOperation(opID, "done", "op_done", true, "", "")
}

func validateCachedImage(image *CacheImage, imageDir string) error {
	if image == nil || image.Path == "" {
		return errors.New("no verified image")
	}
	cleanDir := filepath.Clean(imageDir)
	cleanPath := filepath.Clean(image.Path)
	if filepath.Dir(cleanPath) != cleanDir {
		return errors.New("cached image is outside the installer cache")
	}
	st, err := os.Lstat(cleanPath)
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() || st.Mode()&os.ModeSymlink != 0 {
		return errors.New("cached image is not a regular file")
	}
	if st.Size() != image.Size {
		return fmt.Errorf("cached image size changed")
	}
	return nil
}

func verifyImageSHA(ctx context.Context, image *CacheImage, progress func(done, total int64)) error {
	sum, size, err := hashFileProgress(ctx, image.Path, progress)
	if err != nil {
		return err
	}
	if size != image.Size {
		return fmt.Errorf("image size changed: expected %d, got %d", image.Size, size)
	}
	if !strings.EqualFold(sum, image.SHA256) {
		return fmt.Errorf("image SHA-256 changed")
	}
	return nil
}
