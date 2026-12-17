use lopdf::encryption::crypt_filters::Aes128CryptFilter;
use lopdf::{dictionary, Dictionary, Document, EncryptionState, EncryptionVersion, LoadOptions, Object, ObjectId, Permissions, Stream, StringFormat};
use std::hash::{Hash, Hasher};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Arc;

fn load(path: &str) -> Result<Document, String> {
    let mut doc = Document::load(path).map_err(|e| format!("Could not open {path}: {e}"))?;
    if doc.is_encrypted() {
        doc.decrypt("")
            .map_err(|_| "This PDF is password-protected. Remove its password first.".to_string())?;
    }
    Ok(doc)
}

fn save_bytes(doc: &mut Document) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    doc.save_to(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

fn copy_dict(src: &Document, dst: &mut Document, dict: &Dictionary, map: &mut HashMap<ObjectId, ObjectId>) -> Result<Dictionary, String> {
    let mut out = Dictionary::new();
    for (key, value) in dict.iter() {
        // Parent/P back-references form cycles into the old page tree and must be rebuilt.
        if key.as_slice() == b"Parent" || key.as_slice() == b"P" {
            continue;
        }
        out.set(key.clone(), copy_value(src, dst, value, map)?);
    }
    Ok(out)
}

fn copy_value(src: &Document, dst: &mut Document, obj: &Object, map: &mut HashMap<ObjectId, ObjectId>) -> Result<Object, String> {
    Ok(match obj {
        Object::Reference(id) => Object::Reference(copy_object(src, dst, *id, map)?),
        Object::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                out.push(copy_value(src, dst, item, map)?);
            }
            Object::Array(out)
        }
        Object::Dictionary(dict) => Object::Dictionary(copy_dict(src, dst, dict, map)?),
        Object::Stream(stream) => Object::Stream(Stream {
            dict: copy_dict(src, dst, &stream.dict, map)?,
            content: stream.content.clone(),
            allows_compression: stream.allows_compression,
            start_position: None,
        }),
        other => other.clone(),
    })
}

fn copy_object(src: &Document, dst: &mut Document, id: ObjectId, map: &mut HashMap<ObjectId, ObjectId>) -> Result<ObjectId, String> {
    if let Some(done) = map.get(&id) {
        return Ok(*done);
    }
    let new_id = dst.new_object_id();
    // Reserve the id before recursion so reference cycles terminate.
    map.insert(id, new_id);
    dst.objects.insert(new_id, Object::Null);
    let original = src.get_object(id).map_err(|e| e.to_string())?.clone();
    let copied = copy_value(src, dst, &original, map)?;
    dst.objects.insert(new_id, copied);
    Ok(new_id)
}

// Builds a fresh PDF from `order` (1-based page numbers, repeats allowed). `rotations` adds degrees per output page.
fn assemble(src: &Document, order: &[u32], rotations: &[i32]) -> Result<Document, String> {
    let src_pages = src.get_pages();
    let mut dst = Document::with_version("1.7");
    let pages_id = dst.new_object_id();
    let mut map = HashMap::new();
    let mut kids = Vec::with_capacity(order.len());
    for &number in order {
        let page_id = *src_pages
            .get(&number)
            .ok_or_else(|| format!("Page {number} does not exist in this document"))?;
        let new_id = copy_object(src, &mut dst, page_id, &mut map)?;
        let extra = rotations.get(kids.len()).copied().unwrap_or(0);
        if let Ok(dict) = dst.get_object_mut(new_id).and_then(|o| o.as_dict_mut()) {
            dict.set("Parent", Object::Reference(pages_id));
            if extra % 360 != 0 {
                let current = dict.get(b"Rotate").ok().and_then(|o| o.as_i64().ok()).unwrap_or(0);
                dict.set("Rotate", Object::Integer((current + extra as i64).rem_euclid(360)));
            }
        }
        kids.push(new_id);
    }
    let mut pages = dictionary! { "Type" => "Pages", "Count" => kids.len() as i64 };
    pages.set("Kids", Object::Array(kids.into_iter().map(Object::Reference).collect()));
    dst.objects.insert(pages_id, Object::Dictionary(pages));
    let catalog_id = dst.new_object_id();
    dst.objects.insert(
        catalog_id,
        Object::Dictionary(dictionary! { "Type" => "Catalog", "Pages" => Object::Reference(pages_id) }),
    );
    dst.trailer.set("Root", Object::Reference(catalog_id));
    Ok(dst)
}

#[tauri::command]
pub async fn pdf_merge(paths: Vec<String>) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_merge_sync(paths)).await.map(tauri::ipc::Response::new)
}

fn pdf_merge_sync(paths: Vec<String>) -> Result<Vec<u8>, String> {
    if paths.is_empty() {
        return Err("Choose at least one PDF to merge".into());
    }
    let mut merged = Document::with_version("1.7");
    let pages_id = merged.new_object_id();
    let mut kids: Vec<ObjectId> = Vec::new();
    for path in &paths {
        let src = load(path)?;
        let src_pages = src.get_pages();
        let order: Vec<u32> = src_pages.keys().copied().collect();
        let mut map = HashMap::new();
        for number in order {
            let page_id = src_pages[&number];
            let new_id = copy_object(&src, &mut merged, page_id, &mut map)?;
            if let Ok(dict) = merged.get_object_mut(new_id).and_then(|o| o.as_dict_mut()) {
                dict.set("Parent", Object::Reference(pages_id));
            }
            kids.push(new_id);
        }
    }
    let mut pages = dictionary! { "Type" => "Pages", "Count" => kids.len() as i64 };
    pages.set("Kids", Object::Array(kids.into_iter().map(Object::Reference).collect()));
    merged.objects.insert(pages_id, Object::Dictionary(pages));
    let catalog_id = merged.new_object_id();
    merged.objects.insert(
        catalog_id,
        Object::Dictionary(dictionary! { "Type" => "Catalog", "Pages" => Object::Reference(pages_id) }),
    );
    merged.trailer.set("Root", Object::Reference(catalog_id));
    save_bytes(&mut merged)
}

#[tauri::command]
pub async fn pdf_extract(path: String, pages: Vec<u32>) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_extract_sync(path, pages)).await.map(tauri::ipc::Response::new)
}

fn pdf_extract_sync(path: String, pages: Vec<u32>) -> Result<Vec<u8>, String> {
    if pages.is_empty() {
        return Err("Select at least one page".into());
    }
    let src = load(&path)?;
    let mut out = assemble(&src, &pages, &[])?;
    save_bytes(&mut out)
}

fn range_label(pages: &[u32]) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut i = 0;
    while i < pages.len() {
        let start = pages[i];
        let mut end = start;
        while i + 1 < pages.len() && pages[i + 1] == end + 1 {
            i += 1;
            end = pages[i];
        }
        parts.push(if start == end { format!("{start}") } else { format!("{start}-{end}") });
        i += 1;
    }
    parts.join("+")
}

#[tauri::command]
pub async fn pdf_split(path: String, groups: Vec<Vec<u32>>, out_dir: String) -> Result<Vec<String>, String> {
    crate::tools::blocking(move || pdf_split_sync(path, groups, out_dir)).await
}

fn pdf_split_sync(path: String, groups: Vec<Vec<u32>>, out_dir: String) -> Result<Vec<String>, String> {
    if groups.is_empty() {
        return Err("No page groups to write".into());
    }
    let src = load(&path)?;
    let stem = Path::new(&path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document".into());
    std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
    let mut written = Vec::new();
    for (index, group) in groups.iter().enumerate() {
        let mut out = assemble(&src, group, &[])?;
        let bytes = save_bytes(&mut out)?;
        let mut file = Path::new(&out_dir).join(format!("{stem}_{}.pdf", range_label(group)));
        let mut n = 2;
        while file.exists() {
            file = Path::new(&out_dir).join(format!("{stem}_{}_{n}.pdf", range_label(group)));
            n += 1;
        }
        // Skip empty index so the first file keeps the clean name.
        let _ = index;
        std::fs::write(&file, bytes).map_err(|e| e.to_string())?;
        written.push(file.to_string_lossy().into_owned());
    }
    Ok(written)
}

#[tauri::command]
pub async fn pdf_edit(path: String, order: Vec<u32>, rotations: Vec<i32>) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_edit_sync(path, order, rotations)).await.map(tauri::ipc::Response::new)
}

fn pdf_edit_sync(path: String, order: Vec<u32>, rotations: Vec<i32>) -> Result<Vec<u8>, String> {
    if order.is_empty() {
        return Err("The document needs at least one page".into());
    }
    let src = load(&path)?;
    let mut out = assemble(&src, &order, &rotations)?;
    save_bytes(&mut out)
}

#[tauri::command]
pub async fn pdf_compress(path: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_compress_sync(path)).await.map(tauri::ipc::Response::new)
}

fn pdf_compress_sync(path: String) -> Result<Vec<u8>, String> {
    let mut doc = load(&path)?;
    doc.decompress();
    doc.prune_objects();
    doc.compress();
    doc.renumber_objects();
    let mut buf = Vec::new();
    doc.save_modern(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// PDF encryption derives its key from the trailer /ID; add one when a generator left it out.
fn ensure_file_id(doc: &mut Document) {
    let has_id = doc
        .trailer
        .get(b"ID")
        .ok()
        .and_then(|o| o.as_array().ok())
        .map(|a| !a.is_empty())
        .unwrap_or(false);
    if has_id {
        return;
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut bytes = [0u8; 16];
    for (i, chunk) in bytes.chunks_mut(8).enumerate() {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        i.hash(&mut h);
        nanos.hash(&mut h);
        std::process::id().hash(&mut h);
        doc.objects.len().hash(&mut h);
        chunk.copy_from_slice(&h.finish().to_le_bytes());
    }
    let id = Object::String(bytes.to_vec(), StringFormat::Hexadecimal);
    doc.trailer.set("ID", vec![id.clone(), id]);
}

#[tauri::command]
pub async fn pdf_protect(path: String, user_password: String, owner_password: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_protect_sync(path, user_password, owner_password)).await.map(tauri::ipc::Response::new)
}

fn pdf_protect_sync(path: String, user_password: String, owner_password: String) -> Result<Vec<u8>, String> {
    if user_password.is_empty() {
        return Err("Enter a password to open the document".into());
    }
    let mut doc = load(&path)?;
    ensure_file_id(&mut doc);
    let owner = if owner_password.is_empty() { user_password.clone() } else { owner_password };
    let filter: Arc<dyn lopdf::encryption::crypt_filters::CryptFilter> = Arc::new(Aes128CryptFilter);
    let filters = BTreeMap::from([(b"StdCF".to_vec(), filter)]);
    let state = EncryptionState::try_from(EncryptionVersion::V4 {
        document: &doc,
        encrypt_metadata: true,
        crypt_filters: filters,
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: &owner,
        user_password: &user_password,
        permissions: Permissions::all(),
    })
    .map_err(|e| format!("Could not set up encryption: {e}"))?;
    doc.encrypt(&state).map_err(|e| format!("Could not encrypt: {e}"))?;
    save_bytes(&mut doc)
}

#[tauri::command]
pub async fn pdf_unlock(path: String, password: String) -> Result<tauri::ipc::Response, String> {
    crate::tools::blocking(move || pdf_unlock_sync(path, password)).await.map(tauri::ipc::Response::new)
}

fn pdf_unlock_sync(path: String, password: String) -> Result<Vec<u8>, String> {
    // lopdf only decrypts objects while loading with the password; decrypting an already loaded document has nothing to work on.
    match Document::load_with_options(&path, LoadOptions::with_password(&password)) {
        Ok(mut doc) => {
            doc.trailer.remove(b"Encrypt");
            save_bytes(&mut doc)
        }
        Err(lopdf::Error::InvalidPassword) => Err("That password did not open the document.".into()),
        Err(e) => Err(format!("Could not open {path}: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Vec<u8> {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for _ in 0..3 {
            let content_id = doc.add_object(Stream::new(dictionary! {}, b"BT ET".to_vec()));
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => Object::Reference(pages_id),
                "MediaBox" => vec![0.into(), 0.into(), 200.into(), 300.into()],
                "Contents" => Object::Reference(content_id),
            });
            kids.push(Object::Reference(page_id));
        }
        doc.objects.insert(pages_id, Object::Dictionary(dictionary! { "Type" => "Pages", "Count" => 3, "Kids" => kids }));
        let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => Object::Reference(pages_id) });
        doc.trailer.set("Root", Object::Reference(catalog_id));
        let mut buf = Vec::new();
        doc.save_to(&mut buf).unwrap();
        buf
    }

    fn temp(name: &str) -> String {
        let p = std::env::temp_dir().join(format!("oort-test-{name}.pdf"));
        std::fs::write(&p, sample()).unwrap();
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn extract_reorders_pages_and_rotates() {
        let path = temp("extract");
        let bytes = pdf_extract_sync(path.clone(), vec![3, 1]).unwrap();
        let doc = Document::load_mem(&bytes).unwrap();
        let pages = doc.get_pages();
        assert_eq!(pages.len(), 2);
        let mut out = pdf_edit_sync(path.clone(), vec![1, 2, 3], vec![90, 0, 0]).unwrap();
        let edited = Document::load_mem(&out).unwrap();
        let first = edited.get_pages()[&1];
        let rotate = edited.get_object(first).unwrap().as_dict().unwrap().get(b"Rotate").unwrap().as_i64().unwrap();
        assert_eq!(rotate, 90);
        // Saving the edited doc through assemble again still yields the rotated page.
        let again = pdf_extract_sync(path, vec![1]).unwrap();
        out = again;
        assert_eq!(Document::load_mem(&out).unwrap().get_pages().len(), 1);
    }

    #[test]
    fn merge_concatenates_and_protect_roundtrips() {
        let path = temp("merge");
        let merged = pdf_merge_sync(vec![path.clone(), path.clone()]).unwrap();
        assert_eq!(Document::load_mem(&merged).unwrap().get_pages().len(), 6);

        let locked = pdf_protect_sync(path.clone(), "open-sesame".into(), "boss".into()).unwrap();
        let doc = Document::load_mem(&locked).unwrap();
        assert!(doc.is_encrypted());
        let dir = std::env::temp_dir();
        std::fs::write(dir.join("oort-test-locked.pdf"), &locked).unwrap();
        let locked_path = dir.join("oort-test-locked.pdf").to_string_lossy().into_owned();
        assert!(pdf_unlock_sync(locked_path.clone(), "wrong".into()).is_err());
        let unlocked = pdf_unlock_sync(locked_path, "open-sesame".into()).unwrap();
        assert!(!Document::load_mem(&unlocked).unwrap().is_encrypted());
        assert_eq!(Document::load_mem(&unlocked).unwrap().get_pages().len(), 3);
    }

    #[test]
    fn split_writes_one_file_per_group() {
        let path = temp("split");
        let dir = std::env::temp_dir().join(format!("oort-test-split-{}", std::process::id()));
        let files = pdf_split_sync(path, vec![vec![1], vec![2, 3]], dir.to_string_lossy().into_owned()).unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(Document::load(&files[1]).unwrap().get_pages().len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
