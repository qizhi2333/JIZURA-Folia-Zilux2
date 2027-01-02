#!/usr/bin/env node
/**
 * tools/android-model-package-test.mjs
 * 纯 Java 模型导入器单元 + 集成测试：只用 JDK（javac + java），不依赖 Android SDK。
 * 所有临时文件放在系统临时目录下并在 finally 中彻底删除。
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALLER_JAVA = path.join(
  ROOT, 'mobile', 'android', 'app', 'src', 'main', 'java', 'com', 'jizura', 'app', 'ModelPackageInstaller.java',
);
const IS_WIN = process.platform === 'win32';

function findJdkTool(name) {
  const exe = IS_WIN ? `${name}.exe` : name;
  const homes = [];
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  const reaEnv = 'C:/rea-env';
  if (existsSync(reaEnv)) {
    try {
      for (const n of readdirSync(reaEnv)) {
        if (/^jdk-(2[1-9]|[3-9]\d)/i.test(n)) homes.push(path.join(reaEnv, n));
      }
    } catch { /* ignore */ }
  }
  for (const home of homes) {
    const p = path.join(home, 'bin', exe);
    if (existsSync(p)) return p;
  }
  return exe;
}

const JAVA_TEST_SOURCE = String.raw`
import com.jizura.app.ModelPackageInstaller;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public class ModelInstallerTestMain {
    private static int passed = 0;

    private static void check(boolean cond, String name) throws Exception {
        if (!cond) throw new AssertionError("FAILED: " + name);
        passed++;
        System.out.println("  PASS " + name);
    }

    public static void main(String[] args) throws Exception {
        File work = new File(args[0]).getCanonicalFile();
        if (!work.isDirectory() && !work.mkdirs()) throw new IOException("cannot mkdir " + work);

        String[] bad = { "../evil", "a/../../b", "C:/evil", "\\\\server\\share", "/abs", "a:b",
            "foo/..\\bar", "nul\0x", "", "C:\\Windows\\x", "./../x" };
        for (String s : bad) {
            boolean threw = false;
            try { ModelPackageInstaller.validateEntryName(s); } catch (IOException e) { threw = true; }
            check(threw, "validateEntryName rejects: " + s.replace("\0", "\\0"));
        }
        check("sensevoice/model.int8.onnx".equals(
            ModelPackageInstaller.validateEntryName("sensevoice/model.int8.onnx")), "validate normal path");
        check("sensevoice/model.int8.onnx".equals(
            ModelPackageInstaller.validateEntryName("./sensevoice\\model.int8.onnx")), "validate backslash normalize");
        check("a/b.txt".equals(
            ModelPackageInstaller.validateEntryName("a//./b.txt")), "validate dot segment normalize");

        byte[] modelData = new byte[96 * 1024];
        for (int i = 0; i < modelData.length; i++) modelData[i] = (byte) ((i * 31 + 7) & 0xFF);
        byte[] tokensData = new byte[24 * 1024];
        for (int i = 0; i < tokensData.length; i++) tokensData[i] = (byte) (i % 251);

        File root = new File(work, "case-valid");
        File target = new File(root, "sensevoice");
        byte[] goodZip = buildZip(modelData, tokensData, true, "sensevoice/", null, true);
        ModelPackageInstaller.InstallResult r1 = ModelPackageInstaller.installZip(
            new ByteArrayInputStream(goodZip), target, root.getParentFile(),
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024),
            (p, s) -> { if (p < 0 || p > 100) throw new IllegalArgumentException("bad percent"); });
        check(r1.modelBytes == modelData.length, "small manifest zip installed");
        check(new File(target, "model.int8.onnx").isFile() && new File(target, "tokens.txt").isFile(),
            "files placed directly in target root");
        check(!new File(target, "sensevoice").exists(), "no nested sensevoice/sensevoice");
        check(Arrays.equals(modelData, Files.readAllBytes(new File(target, "model.int8.onnx").toPath())),
            "model bytes identical after install");
        check(noPartialLeft(work), "no .partial temp dir left after success");

        File nestedRoot = new File(work, "case-nested");
        File nestedTarget = new File(nestedRoot, "sensevoice");
        byte[] nestedZip = buildZip(modelData, tokensData, true, "asr-models/sensevoice/", null, true);
        ModelPackageInstaller.installZip(new ByteArrayInputStream(nestedZip), nestedTarget, null,
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null);
        check(new File(nestedTarget, "model.int8.onnx").isFile()
            && new File(nestedTarget, "tokens.txt").isFile()
            && !new File(nestedTarget, "sensevoice").exists(), "strip outer top-level directory prefix");

        File slipParent = new File(work, "case-slip");
        File slipTarget = new File(slipParent, "sensevoice");
        byte[] slipZip = buildZip(modelData, tokensData, true, "sensevoice/", "../evil.txt", false);
        expectIOException(() -> ModelPackageInstaller.installZip(
            new ByteArrayInputStream(slipZip), slipTarget, null,
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null), "zip-slip rejected");
        check(!new File(work, "evil.txt").exists() && !new File(slipParent, "evil.txt").exists(),
            "zip-slip did not write outside target");
        check(noPartialLeft(work), "no .partial temp dir left after zip-slip failure");

        File tamperParent = new File(work, "case-tamper");
        File tamperTarget = new File(tamperParent, "sensevoice");
        byte[] goodForOld = buildZip(modelData, tokensData, true, "sensevoice/", null, false);
        ModelPackageInstaller.installZip(new ByteArrayInputStream(goodForOld), tamperTarget, null,
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null);
        byte[] oldBefore = Files.readAllBytes(new File(tamperTarget, "model.int8.onnx").toPath());

        byte[] corrupted = modelData.clone();
        corrupted[100] ^= 0x7F;
        byte[] badShaZip = buildZipWithPayloadAndManifest(corrupted, modelData, tokensData, "sensevoice/");
        String shaErr = expectIOException(() -> ModelPackageInstaller.installZip(
            new ByteArrayInputStream(badShaZip), tamperTarget, null,
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null), "tampered sha256 rejected");
        check(shaErr.contains("SHA-256") || shaErr.contains("校验"), "sha error message is informative");
        check(Arrays.equals(oldBefore, Files.readAllBytes(new File(tamperTarget, "model.int8.onnx").toPath())),
            "old model untouched after sha failure");
        check(noPartialLeft(work), "no .partial temp dir left after sha failure");

        String spaceErr = expectIOException(() -> ModelPackageInstaller.installZip(
            new ByteArrayInputStream(goodForOld), tamperTarget, null,
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024), null), "low disk space rejected");
        check(spaceErr.contains("空间不足"), "space error message is informative: " + spaceErr);
        check(Arrays.equals(oldBefore, Files.readAllBytes(new File(tamperTarget, "model.int8.onnx").toPath())),
            "old model untouched after space failure");
        check(noPartialLeft(work), "no .partial temp dir left after space failure");

        File srcDir = new File(work, "case-dir-src");
        File bundleDir = new File(srcDir, "bundle");
        File nestedSrc = new File(bundleDir, "sensevoice");
        writeBytes(new File(nestedSrc, "model.int8.onnx"), modelData);
        writeBytes(new File(nestedSrc, "tokens.txt"), tokensData);
        writeBytes(new File(bundleDir, "manifest.json"),
            manifestJson(modelData, tokensData).getBytes(StandardCharsets.UTF_8));
        File dirTarget = new File(work, "case-dir-out/sensevoice");
        ModelPackageInstaller.installDirectory(bundleDir, dirTarget, null,
            64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null);
        check(new File(dirTarget, "model.int8.onnx").isFile()
            && Arrays.equals(modelData, Files.readAllBytes(new File(dirTarget, "model.int8.onnx").toPath())),
            "installDirectory imports sensevoice subdirectory layout");

        File smallNoManifest = new File(work, "case-nomani-small/sensevoice");
        expectIOException(() -> ModelPackageInstaller.installZip(
            new ByteArrayInputStream(buildZip(modelData, tokensData, false, "sensevoice/", null, false)),
            smallNoManifest, null, 64L * 1024 * 1024, 128L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null),
            "manifest-free tiny model rejected");
        byte[] bigModel = new byte[52 * 1024 * 1024];
        for (int i = 0; i < bigModel.length; i += 65536) bigModel[i] = (byte) (i & 0xFF);
        File bigTarget = new File(work, "case-nomani-big/sensevoice");
        ModelPackageInstaller.installZip(
            new ByteArrayInputStream(buildZip(bigModel, tokensData, false, "sensevoice/", null, false)),
            bigTarget, null, 128L * 1024 * 1024, 256L * 1024 * 1024, fixedSpace(1024L * 1024 * 1024), null);
        check(new File(bigTarget, "model.int8.onnx").length() == bigModel.length,
            "manifest-free >=50MB model accepted and tokens non-empty");

        if (args.length > 1 && args[1] != null && args[1].length() > 0) {
            File realZip = new File(args[1]);
            if (realZip.isFile()) {
                File realParent = new File(work, "case-real");
                File realTarget = new File(realParent, "sensevoice");
                long t0 = System.currentTimeMillis();
                try (InputStream in = new BufferedInputStream(new FileInputStream(realZip))) {
                    ModelPackageInstaller.InstallResult rr = ModelPackageInstaller.installZip(
                        in, realTarget, null,
                        1024L * 1024 * 1024, 2L * 1024 * 1024 * 1024,
                        fixedSpace(16L * 1024 * 1024 * 1024),
                        (p, s) -> { });
                    long dt = System.currentTimeMillis() - t0;
                    System.out.println("  [real] imported in " + dt + " ms, modelBytes=" + rr.modelBytes
                        + ", tokensBytes=" + rr.tokensBytes);
                    check(rr.modelBytes == 239233841L, "real model byte size matches 239233841");
                    check(rr.tokensBytes == 315894L, "real tokens byte size matches 315894");
                    check(new File(realTarget, "model.int8.onnx").isFile()
                        && new File(realTarget, "tokens.txt").isFile()
                        && !new File(realTarget, "sensevoice").exists(), "real zip flattened to sensevoice root");
                    String modelSha = sha256Hex(new File(realTarget, "model.int8.onnx"));
                    String tokensSha = sha256Hex(new File(realTarget, "tokens.txt"));
                    check("c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51".equals(modelSha),
                        "real model SHA-256 verified");
                    check("f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc".equals(tokensSha),
                        "real tokens SHA-256 verified");
                    check(noPartialLeft(work), "no .partial dir remains after real zip import");
                    Files.delete(new File(realTarget, "model.int8.onnx").toPath());
                    Files.delete(new File(realTarget, "tokens.txt").toPath());
                    check(!new File(realTarget, "model.int8.onnx").exists(), "real model temp files deleted immediately");
                }
            }
        }

        System.out.println("JAVA_TEST_PASS total=" + passed);
    }

    private interface Action { void run() throws Exception; }

    private static String expectIOException(Action a, String label) throws Exception {
        try {
            a.run();
        } catch (IOException e) {
            passed++;
            System.out.println("  PASS " + label + " -> " + e.getMessage());
            return String.valueOf(e.getMessage());
        }
        throw new AssertionError("Expected IOException for: " + label);
    }

    private static ModelPackageInstaller.SpaceProvider fixedSpace(long bytes) {
        return new ModelPackageInstaller.SpaceProvider() {
            @Override public long getUsableSpace(File dir) { return bytes; }
        };
    }

    private static boolean noPartialLeft(File parent) {
        if (!parent.exists()) return true;
        File[] kids = parent.listFiles();
        if (kids == null) return true;
        for (File k : kids) if (k.getName().startsWith(".partial-")) return false;
        return true;
    }

    private static String sha256Hex(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) != -1) md.update(b, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte v : md.digest()) sb.append(String.format("%02x", v & 0xff));
        return sb.toString();
    }

    private static String sha256Bytes(byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        md.update(data);
        StringBuilder sb = new StringBuilder();
        for (byte v : md.digest()) sb.append(String.format("%02x", v & 0xff));
        return sb.toString();
    }

    private static void writeBytes(File f, byte[] data) throws IOException {
        File p = f.getParentFile();
        if (p != null) p.mkdirs();
        try (OutputStream out = new FileOutputStream(f)) { out.write(data); }
    }

    private static String manifestJson(byte[] model, byte[] tokens) throws Exception {
        return "{\n  \"schemaVersion\": 1,\n  \"bundleId\": \"test\",\n  \"note\": \"模型\\\"校验\\\"\\n换行\","
            + " \"files\": [\n"
            + "    {\"path\": \"sensevoice/model.int8.onnx\", \"bytes\": " + model.length + ", \"sha256\": \"" + sha256Bytes(model) + "\"},\n"
            + "    {\"path\": \"sensevoice/tokens.txt\", \"bytes\": " + tokens.length + ", \"sha256\": \"" + sha256Bytes(tokens) + "\"}\n"
            + "  ]\n}\n";
    }

    private static byte[] buildZip(byte[] model, byte[] tokens, boolean withManifest, String dirPrefix,
                                   String extraEntry, boolean dirEntries) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(bos)) {
            if (dirEntries) {
                zos.putNextEntry(new ZipEntry(dirPrefix));
                zos.closeEntry();
            }
            String base = dirPrefix.substring(0, dirPrefix.length() - "sensevoice/".length());
            if (withManifest) {
                zos.putNextEntry(new ZipEntry(base + "manifest.json"));
                zos.write(manifestJson(model, tokens).getBytes(StandardCharsets.UTF_8));
                zos.closeEntry();
            }
            zos.putNextEntry(new ZipEntry(base + "安装说明.txt"));
            zos.write("安装说明：请通过应用内导入功能安装此模型包。".getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();
            zos.putNextEntry(new ZipEntry(dirPrefix + "model.int8.onnx"));
            zos.write(model);
            zos.closeEntry();
            zos.putNextEntry(new ZipEntry(dirPrefix + "tokens.txt"));
            zos.write(tokens);
            zos.closeEntry();
            if (extraEntry != null) {
                zos.putNextEntry(new ZipEntry(extraEntry));
                zos.write("evil".getBytes(StandardCharsets.UTF_8));
                zos.closeEntry();
            }
        }
        return bos.toByteArray();
    }

    private static byte[] buildZipWithPayloadAndManifest(byte[] payload, byte[] expectedModel, byte[] tokens,
                                                         String dirPrefix) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(bos)) {
            zos.putNextEntry(new ZipEntry("manifest.json"));
            zos.write(manifestJson(expectedModel, tokens).getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();
            zos.putNextEntry(new ZipEntry(dirPrefix + "model.int8.onnx"));
            zos.write(payload);
            zos.closeEntry();
            zos.putNextEntry(new ZipEntry(dirPrefix + "tokens.txt"));
            zos.write(tokens);
            zos.closeEntry();
        }
        return bos.toByteArray();
    }
}
`;

let tmp = null;
let extractTmp = null;
try {
  if (!existsSync(INSTALLER_JAVA)) throw new Error('找不到 ModelPackageInstaller.java：' + INSTALLER_JAVA);
  tmp = mkdtempSync(path.join(os.tmpdir(), 'jz-mj-'));
  extractTmp = mkdtempSync(path.join(os.tmpdir(), 'jz-mx-'));
  const testJava = path.join(tmp, 'ModelInstallerTestMain.java');
  writeFileSync(testJava, JAVA_TEST_SOURCE, 'utf8');

  const javac = findJdkTool('javac');
  const java = findJdkTool('java');
  console.log('== ModelPackageInstaller 纯 Java 测试 ==');
  console.log('javac:', javac);
  const compile = spawnSync(javac, [
    '-encoding', 'UTF-8', '-d', tmp, INSTALLER_JAVA, testJava,
  ], { encoding: 'utf8' });
  if (compile.status !== 0) {
    console.error(compile.stdout || '');
    console.error(compile.stderr || '');
    throw new Error('javac 编译失败（exit ' + compile.status + '）');
  }
  console.log('  PASS javac -encoding UTF-8 编译通过');

  const realZipCandidates = [
    process.env.JIZURA_MODEL_ZIP,
    path.resolve(ROOT, '..', '模型发布包', 'JIZURA-Model-Mobile-SenseVoice.zip'),
    path.resolve(ROOT, '模型发布包', 'JIZURA-Model-Mobile-SenseVoice.zip'),
    path.resolve(ROOT, '..', '..', '模型发布包', 'JIZURA-Model-Mobile-SenseVoice.zip'),
  ].filter(Boolean);
  const realZip = realZipCandidates.find((p) => existsSync(p)) || '';

  const run = spawnSync(java, [
    '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8',
    '-cp', tmp, 'ModelInstallerTestMain', path.join(extractTmp, 'work'), realZip,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.stderr) process.stderr.write(run.stderr);
  if (run.status !== 0) throw new Error('Java 测试执行失败（exit ' + run.status + '）');
  if (!run.stdout.includes('JAVA_TEST_PASS')) throw new Error('Java 测试未输出 JAVA_TEST_PASS');
  if (!realZip) {
    console.log('  INFO 未检测到本地发布模型 zip，跳过真实模型包集成测试');
  } else {
    console.log('  PASS 真实模型包集成测试完成（SHA-256 + UTF-8 路径 + 目录拍平全部通过，临时解压已删除）');
  }
  console.log('MODEL_PACKAGE_TEST PASS');
} finally {
  if (extractTmp && existsSync(extractTmp)) rmSync(extractTmp, { recursive: true, force: true });
  if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  console.log('临时编译/解压目录清理完成：', extractTmp && !existsSync(extractTmp) && tmp && !existsSync(tmp) ? 'OK' : 'CHECK');
}
