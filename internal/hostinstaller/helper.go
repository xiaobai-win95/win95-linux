package hostinstaller

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var planSHA = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)

type helperStatus struct {
	Format     int       `json:"format"`
	Stage      string    `json:"stage"`
	Message    string    `json:"message,omitempty"`
	Done       int64     `json:"done,omitempty"`
	Total      int64     `json:"total,omitempty"`
	ErrorCode  string    `json:"errorCode,omitempty"`
	Error      string    `json:"error,omitempty"`
	Finished   bool      `json:"finished"`
	OK         bool      `json:"ok"`
	BackupPath string    `json:"backupPath,omitempty"`
	Warnings   []string  `json:"warnings,omitempty"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

type statusWriter struct {
	path    string
	last    time.Time
	current helperStatus
}

func newStatusWriter(path string) *statusWriter {
	return &statusWriter{path: path, current: helperStatus{Format: 1, Stage: "preflight"}}
}

func (s *statusWriter) update(stage string, done, total int64, message string) {
	s.current.Format = 1
	s.current.Stage = stage
	s.current.Done = done
	s.current.Total = total
	s.current.Message = message
	s.current.UpdatedAt = time.Now().UTC()
	s.current.Finished = false
	s.current.OK = false
	_ = atomicWriteFile(s.path, statusJSON(s.current), 0o644)
	s.last = time.Now()
}

func (s *statusWriter) finish(ok bool, code, message, backupPath string, warnings []string) {
	s.current.Format = 1
	s.current.Finished = true
	s.current.OK = ok
	s.current.ErrorCode = code
	s.current.Error = message
	s.current.BackupPath = backupPath
	s.current.Warnings = warnings
	if ok {
		s.current.Stage = "done"
	} else {
		s.current.Stage = "error"
	}
	s.current.UpdatedAt = time.Now().UTC()
	_ = atomicWriteFile(s.path, statusJSON(s.current), 0o644)
}

func statusJSON(st helperStatus) []byte {
	data, _ := json.MarshalIndent(st, "", "  ")
	return append(data, '\n')
}

func readHelperStatus(path string) (helperStatus, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return helperStatus{}, err
	}
	var st helperStatus
	if err := json.Unmarshal(data, &st); err != nil {
		return helperStatus{}, err
	}
	if st.Format != 1 {
		return helperStatus{}, errors.New("unsupported helper status format")
	}
	return st, nil
}

func readHelperPlan(path string) (*HelperPlan, error) {
	st, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, errors.New("helper plan is not a regular file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 1<<20))
	if err != nil {
		return nil, err
	}
	var plan HelperPlan
	if err := json.Unmarshal(data, &plan); err != nil {
		return nil, fmt.Errorf("decode helper plan: %w", err)
	}
	if plan.Format != 1 || plan.Operation != "install" {
		return nil, errors.New("unsupported helper plan")
	}
	if !plan.DataAcknowledged {
		return nil, errors.New("destructive operation was not acknowledged")
	}
	if plan.ImagePath == "" || plan.StatusPath == "" || plan.LogPath == "" {
		return nil, errors.New("helper plan is missing required paths")
	}
	if !filepath.IsAbs(plan.ImagePath) || !filepath.IsAbs(plan.StatusPath) || !filepath.IsAbs(plan.LogPath) {
		return nil, errors.New("helper plan paths must be absolute")
	}
	if plan.ImageSize <= 0 || plan.ImageSize%gptSectorSize != 0 {
		return nil, errors.New("installer image size is invalid")
	}
	if !planSHA.MatchString(plan.ImageSHA256) {
		return nil, errors.New("installer image SHA-256 is invalid")
	}
	plan.ImageSHA256 = strings.ToLower(plan.ImageSHA256)
	if plan.Disk.ID == "" || plan.Disk.Path == "" || plan.DiskFingerprint == "" {
		return nil, errors.New("helper plan has no target disk")
	}
	switch plan.BackupMode {
	case "none":
		plan.BackupDisk = nil
		plan.BackupMount = ""
	case "raw", "files":
		if plan.BackupDisk == nil || plan.BackupDisk.ID == "" || plan.BackupMount == "" {
			return nil, errors.New("helper plan is missing the backup disk")
		}
		if plan.BackupDisk.ID == plan.Disk.ID {
			return nil, errors.New("backup disk and target disk are the same")
		}
	default:
		return nil, errors.New("helper plan has an invalid backup mode")
	}
	return &plan, nil
}

func RunHelper(planPath string) int {
	plan, err := readHelperPlan(planPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Windows 95 Linux installer helper: %v\n", err)
		return 2
	}
	status := newStatusWriter(plan.StatusPath)
	status.update("preflight", 0, 0, "validating the installation plan")
	backupPath, warnings, err := executeHelperPlan(plan, status)
	if err != nil {
		code := "install_failed"
		var coded *helperError
		if errors.As(err, &coded) {
			code = coded.Code
		}
		status.finish(false, code, err.Error(), backupPath, warnings)
		fmt.Fprintf(os.Stderr, "install failed: %v\n", err)
		return 1
	}
	status.finish(true, "", "installation media created", backupPath, warnings)
	return 0
}

type helperError struct {
	Code string
	Err  error
}

func (e *helperError) Error() string { return e.Err.Error() }
func (e *helperError) Unwrap() error { return e.Err }

func hErr(code, format string, args ...any) error {
	return &helperError{Code: code, Err: fmt.Errorf(format, args...)}
}

func executeHelperPlan(plan *HelperPlan, status *statusWriter) (string, []string, error) {
	var warnings []string
	imageInfo, err := os.Lstat(plan.ImagePath)
	if err != nil {
		return "", warnings, hErr("image_missing", "installer image disappeared: %v", err)
	}
	if !imageInfo.Mode().IsRegular() {
		return "", warnings, hErr("image_invalid", "installer image is not a regular file")
	}
	if imageInfo.Size() != plan.ImageSize {
		return "", warnings, hErr("image_invalid", "installer image size changed")
	}
	status.update("verify_image", 0, plan.ImageSize, "verifying the installer image")
	sum, err := hashFileForHelper(plan.ImagePath, func(done int64) {
		status.update("verify_image", done, plan.ImageSize, "verifying the installer image")
	})
	if err != nil {
		return "", warnings, hErr("image_invalid", "cannot verify installer image: %v", err)
	}
	if !strings.EqualFold(sum, plan.ImageSHA256) {
		return "", warnings, hErr("image_sha_mismatch", "installer image SHA-256 does not match the verified download")
	}
	gpt, err := InspectInstallerImagePath(plan.ImagePath, plan.ImageSize)
	if err != nil {
		return "", warnings, hErr("image_gpt_invalid", "installer image GPT is invalid: %v", err)
	}
	disks, err := EnumerateDisks()
	if err != nil {
		return "", warnings, hErr("disks_failed", "cannot scan disks: %v", err)
	}
	target, ok := findDisk(disks, plan.Disk.ID)
	if !ok || target.Fingerprint != plan.DiskFingerprint || target.Fingerprint != plan.Disk.Fingerprint {
		return "", warnings, hErr("disk_changed", "the target disk changed after confirmation")
	}
	if target.System || target.BlockedCode != "" {
		return "", warnings, hErr("disk_system_online", "refusing to overwrite a disk that is in use by the running system")
	}
	if target.SectorSize != 512 {
		return "", warnings, hErr("disk_sector_size", "the target disk uses %d-byte logical sectors; this image requires 512-byte sectors", target.SectorSize)
	}
	if target.Size < uint64(plan.ImageSize) {
		return "", warnings, hErr("disk_too_small", "the target disk is smaller than the installer image")
	}
	var backupDisk *Disk
	if plan.BackupMode != "none" {
		bd, ok := findDisk(disks, plan.BackupDisk.ID)
		if !ok || bd.Fingerprint != plan.BackupDisk.Fingerprint {
			return "", warnings, hErr("backup_disk_changed", "the backup disk changed after confirmation")
		}
		if bd.ID == target.ID {
			return "", warnings, hErr("backup_same_disk", "backup and target disks are the same device")
		}
		if bd.BackupMount == "" || bd.BackupMount != plan.BackupMount {
			return "", warnings, hErr("backup_no_writable", "the backup disk no longer has the expected writable volume")
		}
		backupDisk = &bd
	}
	if plan.BackupMode == "raw" {
		needed := target.Size + 256<<20
		if backupDisk.BackupFree < needed {
			return "", warnings, hErr("backup_space", "the backup disk does not have enough free space")
		}
		status.update("unmount", 0, 0, "unmounting the target disk for a consistent backup")
		if err := unmountDiskForBackup(target); err != nil {
			return "", warnings, hErr("unmount_failed", "cannot unmount the target disk: %v", err)
		}
		var backupPath string
		backupPath, err = backupRawDisk(plan, target, status)
		if err != nil {
			return backupPath, warnings, err
		}
		warnings = append(warnings, "raw_backup_created")
		if err := writePhase(plan, target, gpt, status); err != nil {
			return backupPath, warnings, err
		}
		return backupPath, warnings, nil
	}
	var backupPath string
	if plan.BackupMode == "files" {
		backupPath, err = backupFiles(plan, target, status)
		if err != nil {
			return backupPath, warnings, err
		}
		warnings = append(warnings, "file_backup_created")
	}
	if err := writePhase(plan, target, gpt, status); err != nil {
		return backupPath, warnings, err
	}
	return backupPath, warnings, nil
}

func writePhase(plan *HelperPlan, original Disk, gpt *InstallerGPT, status *statusWriter) error {
	disks, err := EnumerateDisks()
	if err != nil {
		return hErr("disks_failed", "cannot rescan disks before writing: %v", err)
	}
	target, ok := findDisk(disks, original.ID)
	if !ok || target.Fingerprint != original.Fingerprint {
		return hErr("disk_changed", "the target disk changed before writing")
	}
	if target.System || target.BlockedCode != "" {
		return hErr("disk_system_online", "the target disk became unavailable or is in use")
	}
	status.update("unmount", 0, 0, "unmounting the target disk")
	if err := unmountDiskForWrite(target); err != nil {
		return hErr("unmount_failed", "cannot unmount the target disk: %v", err)
	}
	f, err := openDiskForWrite(target)
	if err != nil {
		return hErr("disk_open_failed", "cannot open the target disk for writing: %v", err)
	}
	defer f.Close()
	if err := writeInstallerImage(plan.ImagePath, plan.ImageSize, plan.ImageSHA256, gpt, f, target.Size, status); err != nil {
		return hErr("write_failed", "the disk write failed and the target may be partially modified: %v", err)
	}
	if err := f.Sync(); err != nil {
		return hErr("sync_failed", "the disk write could not be flushed: %v", err)
	}
	if err := f.Close(); err != nil {
		return hErr("close_failed", "the target disk could not be closed cleanly: %v", err)
	}
	finishDiskWrite(target)
	return nil
}

func hashFileForHelper(path string, progress func(done int64)) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return "", err
	}
	h := sha256.New()
	buf := make([]byte, 1<<20)
	var done int64
	last := time.Now()
	for {
		n, err := f.Read(buf)
		if n > 0 {
			_, _ = h.Write(buf[:n])
			done += int64(n)
			if time.Since(last) > 150*time.Millisecond {
				progress(done)
				last = time.Now()
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", err
		}
	}
	progress(done)
	if done != st.Size() {
		return "", errors.New("image size changed while hashing")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func InspectInstallerImagePath(path string, size int64) (*InstallerGPT, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return InspectInstallerImage(f, size)
}

func writeInstallerImage(imagePath string, imageSize int64, expectedSHA string, gpt *InstallerGPT, dst *os.File, diskSize uint64, status *statusWriter) error {
	src, err := os.Open(imagePath)
	if err != nil {
		return err
	}
	defer src.Close()
	status.update("write", 0, imageSize, "writing the installer image")
	buf := make([]byte, 1<<20)
	var done int64
	last := time.Now()
	for done < imageSize {
		want := int64(len(buf))
		if imageSize-done < want {
			want = imageSize - done
		}
		n, rerr := src.ReadAt(buf[:want], done)
		if n > 0 {
			if err := writeAtFull(dst, buf[:n], done); err != nil {
				return err
			}
			done += int64(n)
			if time.Since(last) > 150*time.Millisecond {
				status.update("write", done, imageSize, "writing the installer image")
				last = time.Now()
			}
		}
		if rerr == io.EOF && done < imageSize {
			return io.ErrUnexpectedEOF
		}
		if rerr != nil && rerr != io.EOF {
			return rerr
		}
	}
	if err := dst.Sync(); err != nil {
		return err
	}
	status.update("readback", 0, imageSize, "reading the disk back for verification")
	h := sha256.New()
	reader := io.NewSectionReader(dst, 0, imageSize)
	done = 0
	last = time.Now()
	for done < imageSize {
		want := int64(len(buf))
		if imageSize-done < want {
			want = imageSize - done
		}
		n, rerr := reader.Read(buf[:want])
		if n > 0 {
			_, _ = h.Write(buf[:n])
			done += int64(n)
			if time.Since(last) > 150*time.Millisecond {
				status.update("readback", done, imageSize, "reading the disk back for verification")
				last = time.Now()
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return rerr
		}
	}
	if done != imageSize {
		return fmt.Errorf("read-back ended after %d of %d bytes", done, imageSize)
	}
	got := hex.EncodeToString(h.Sum(nil))
	if !strings.EqualFold(got, expectedSHA) {
		return fmt.Errorf("read-back SHA-256 does not match the downloaded image")
	}
	status.update("gpt", 0, 0, "finalizing the GPT partition table")
	expanded, err := gpt.Patch(dst, int64(diskSize))
	if err != nil {
		return err
	}
	if expanded {
		status.current.Message = "partition table expanded to the full disk"
	}
	status.update("sync", 0, 0, "flushing disk caches")
	if err := dst.Sync(); err != nil {
		return err
	}
	return nil
}

func writeAtFull(f *os.File, data []byte, off int64) error {
	for len(data) > 0 {
		n, err := f.WriteAt(data, off)
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
		data = data[n:]
		off += int64(n)
	}
	return nil
}
