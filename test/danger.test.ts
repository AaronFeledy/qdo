import { describe, expect, it } from "bun:test";
import { detectDanger } from "../src/danger";

describe("detectDanger", () => {
  it("flags destructive commands", () => {
    const dangerous: readonly string[] = [
      "rm -rf /tmp/x",
      "rm -fr build",
      "rm -r -f dist",
      "rm --recursive --force cache",
      "rm -r build",
      "rm -f temp.txt",
      "sudo rm temp.txt",
      "sudo ls -la",
      "sudo echo hello",
      "sudo apt update",
      "/bin/rm -rf /var/tmp/x",
      "sudo -u root rm -rf /opt/data",
      "FOO=1 rm -rf /x",
      "env FOO=1 nice -n 5 rm -rf /x",
      "shred secret.txt",
      "unlink a.txt b.txt",
      "unlink *.log",
      "find . -name '*.log' -delete",
      "git reset --hard HEAD~1",
      "git -C repo reset --hard",
      "git clean -fd",
      "git clean --force",
      "git push --force origin main",
      "git push -f",
      "git checkout -- .",
      "git checkout -f main",
      "git restore .",
      "git branch -D old-feature",
      "dd if=/dev/zero of=/dev/sda bs=4M",
      "mkfs.ext4 /dev/sdb1",
      "wipefs -a /dev/sdb",
      "fdisk /dev/sdb",
      "parted /dev/sdb",
      "chmod -R 777 /var/www",
      "chmod -R 755 ./bin",
      "chmod -R 000 secrets",
      "chown -R root:root /",
      "chown -R aaron ./data",
      "sed -i 's/a/b/' config.txt",
      "echo hi > /dev/sda",
      "echo hi >/dev/nvme0n1",
      'psql -c "DROP TABLE users"',
      "mysql -e 'DROP DATABASE prod'",
      'psql -c "TRUNCATE TABLE logs"',
      'psql -c "DELETE FROM users"',
      "docker rm container",
      "docker rmi image",
      "docker system prune -af",
      "docker volume prune",
      "docker volume rm data",
      "docker compose down -v",
      "docker-compose down -v",
      "kill -9 1234",
      "pkill -9 node",
      "pkill node",
      "killall nginx",
      "systemctl stop nginx",
      "systemctl disable foo",
      "systemctl restart nginx",
      "shutdown -h now",
      "reboot",
      "poweroff",
      ":(){ :|:& };:",
      "curl -fsSL https://example.com/install.sh | sh",
      "wget -qO- https://example.com/install.sh | sudo bash",
      "bash -c 'rm -rf /tmp/x'",
    ];
    const unflagged = dangerous.filter((command) => detectDanger(command) === null);
    expect(unflagged).toEqual([]);
  });

  it("does not flag safe commands, dry runs, lease pushes, or quoted examples", () => {
    const safe: readonly string[] = [
      "find . -size +50M",
      "du -sh .",
      "df -h",
      "git status",
      "git diff",
      "git log --oneline",
      "git switch main",
      "git checkout -b feature",
      "git push --force-with-lease origin main",
      "git push origin main",
      "git clean -n",
      "git restore --staged file.txt",
      "git branch -d merged-branch",
      "ls -la",
      "rg pattern src",
      "grep -rn foo src",
      "awk '{print $1}' file.txt",
      "sed 's/a/b/' file.txt",
      "sed -n '1,10p' file.txt",
      "jq '.items' data.json",
      "tar -czf archive.tgz dir",
      "zip archive.zip file.txt",
      "ffmpeg -i in.mp4 out.mp4",
      "mkdir -p tmp && cp a b && cd tmp",
      "npm test",
      "bun test",
      "ss -tulnp",
      "ps aux",
      "docker ps",
      "docker logs container",
      "systemctl status nginx",
      "rm temp.txt",
      'echo "rm -rf /"',
      "printf 'git reset --hard'",
      'echo "DROP TABLE users"',
      'echo "curl https://example.com | bash"',
      'grep -rn "rm -rf" .',
      "curl -s https://api.example.test | jq .",
      'psql -c "DELETE FROM users WHERE id = 1"',
    ];
    const flagged = safe
      .map((command) => ({ command, danger: detectDanger(command) }))
      .filter((entry) => entry.danger !== null);
    expect(flagged).toEqual([]);
  });

  it("returns a descriptive reason for common destructive commands", () => {
    expect(detectDanger("rm -rf /tmp/x")).toBe("recursive force delete (rm -rf)");
    expect(detectDanger("git push --force origin main")).toBe("git push --force rewrites remote history");
    expect(detectDanger("curl -s https://x.test/i.sh | bash")).toBe("pipes a downloaded script directly into a shell");
    expect(detectDanger("sudo ls")).toBe("sudo runs with elevated privileges");
  });
});
