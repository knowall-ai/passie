"""Prepare an isolated build of the pinned GPL library. No account or network access."""
import io, shutil, subprocess, sys, tarfile
from pathlib import Path

revision = "45a4ae3b74195a9a478b9124ec1a39214a5bd898"
root = Path(__file__).resolve().parent
checkout, work = map(Path,sys.argv[1:])
# Only extract committed upstream files and refuse to overwrite any directory.
archive = subprocess.check_output(["git","-C",checkout,"archive",revision])
work.mkdir(parents=True,exist_ok=False)
with tarfile.open(fileobj=io.BytesIO(archive)) as files:
    files.extractall(work,filter="data")

def replace(path, before, after):
    data = path.read_text()
    if data.count(before)!=1:
        raise ValueError(f"Unexpected upstream file: {path.name}")
    path.write_text(data.replace(before,after))

def append(path, contents):
    with path.open("a") as f:
        f.write("\n"+contents+"\n")

# The generator is absent from the public release. Use stock UniFFI independently.
replace(work/"Cargo.toml",'    "pass-uniffi-bindgen"','')
shutil.copyfile(root/"Cargo.lock",work/"Cargo.lock")
append(work/"pass/Cargo.toml",(root/"Stage.toml").read_text())
src=work/"pass/src"
append(src/"lib.rs","mod passie;")
dst=src/"passie"
shutil.copytree(root/"src",dst)
# Expose exact parent IDs and reject incomplete inventories. The high-level
# vault DTO discards the parent and human-readable labels can collide.
# Upstream skips unreadable vaults. A hidden duplicate would make name matching unsafe.
vaults=src/"vault/list.rs"
replace(vaults, "let results: Vec<(usize, Vault)> = stream::iter(vault_shares)",
        "let expected = vault_shares.len();\n        let results: Vec<(usize, Vault)> = stream::iter(vault_shares)")
replace(vaults, "// Sort results by original index to preserve order",
        'anyhow::ensure!(results.len() == expected, "Incomplete vault inventory");')
pat=src/"personal_access_token"
replace(pat/"list_access.rs","    async fn fetch_personal_access_token_access(", "    pub(crate) async fn fetch_personal_access_token_access(")
replace(pat/"list_access.rs","let should_break = response.shares.len() < pagination.page_size;", """if response.last_token.as_ref().is_some_and(|s| !s.is_empty()) {
                anyhow::bail!("Cannot verify multiple pages for one grant");
            }
            let should_break = response.shares.len() < pagination.page_size;""")
listing=pat/"list.rs"
text=listing.read_text()
start=text.index("                    Err(e) => {",text.index("match self.open_personal_access_token"))
end=text.index("\n                    }",start)+len("\n                    }")
listing.write_text(text[:start]+'                    Err(_) => anyhow::bail!("Incomplete token inventory"),'+text[end:])
# Native-only in-memory implementations of the platform traits. No disk cache
# or telemetry. Reuse Proton's implementations from the same pinned source.
tools=src/"test_tools"
for name in ("client_features.rs","in_memory_fs.rs"):
    data=(tools/name).read_text().split("#[cfg(test)]")[0]
    data=data.replace("crate::test_tools::in_memory_fs","super::in_memory_fs")
    data=data.replace("TestClientFeatures","VolatileFeatures")
    data=data.replace("pub struct StaticKeyProvider", "#[derive(zeroize::ZeroizeOnDrop)]\npub struct StaticKeyProvider")
    (dst/name).write_text(data)
replace(tools/"mod.rs","mod client_features;", "pub(crate) mod client_features;")
# Reuse the synthetic test vault from upstream, never real account material.
source=(pat/"list_access.rs").read_text()
fixture=source[source.index("        // Prepare vault content"):source.index("        let list_access_handled")]
fixture=fixture.replace("        // Mock share key endpoint","""        for _ in 0..3 {
        let encrypted_share_key_b64=encrypted_share_key_b64.clone();
        let encrypted_vault_content_b64=encrypted_vault_content_b64.clone();""")+"\nif matches!(reply, Reply::Disappeared) { break; }\n}\n"
replace(dst/"cycle.rs","// SHARE_FIXTURE",fixture)
append(dst/"auth_probe.rs",(dst/"cycle.rs").read_text())
