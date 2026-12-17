"""Makes the files the live clamd test must refuse (BL-394, SME-1). Run from this folder:

    python3 make-fixtures.py

vbaProject.bin is the example VBA project from XlsxWriter 3.2.0 (examples/vbaProject.bin,
BSD 2-Clause licence, copyright John McNamara): one harmless macro that shows a message box.
It is an OLE2 compound file, the same structure as a Word 97-2003 document's macro storage, so the
test sends it as the .doc with a macro.
"""
import io
import zipfile

from pypdf import PdfWriter

# A password-protected PDF: one blank page, RC4-128 (pypdf needs no extra library for it), with a user password, so it cannot be opened or scanned.
writer = PdfWriter()
writer.add_blank_page(width=595, height=842)
writer.add_metadata({'/Title': 'Encrypted test file'})
writer.encrypt(user_password='not-for-scanning', owner_password='owner', algorithm='RC4-128')
with open('encrypted.pdf', 'wb') as f:
    writer.write(f)

vba = open('vbaProject.bin', 'rb').read()

# A macro-enabled Word document (.docm content) declared as .docx.
CT = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      '<Default Extension="xml" ContentType="application/xml"/>'
      '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>'
      '<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>'
      '</Types>')
RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        '</Relationships>')
DOC_RELS = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>'
            '</Relationships>')
DOC = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
       '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
       '<w:body><w:p><w:r><w:t>Supporting statement</w:t></w:r></w:p></w:body></w:document>')
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', CT)
    z.writestr('_rels/.rels', RELS)
    z.writestr('word/document.xml', DOC)
    z.writestr('word/_rels/document.xml.rels', DOC_RELS)
    z.writestr('word/vbaProject.bin', vba)
with open('macro-docm-as.docx', 'wb') as f:
    f.write(buf.getvalue())
