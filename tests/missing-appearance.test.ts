import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { inspectPdf, exportPdf } from "../server/pdf";

const fieldNames = ["Vazio", "Sem N", "Preenchido no app", "Preenchido no PDF", "Marca vazia", "Marca ativa", "Normal"];

async function fixture() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const form = doc.getForm();
  fieldNames.forEach((name, i) => {
    const field = name.startsWith("Marca") ? form.createCheckBox(name) : form.createTextField(name);
    field.addToPage(page, { x: 40, y: 700 - i * 50, width: 200, height: 25 });
  });
  form.getTextField("Preenchido no PDF").setText("Valor original");
  form.getTextField("Normal").setText("Normal");
  form.updateFieldAppearances();
  for (const name of fieldNames) {
    const { dict } = form.getField(name).acroField.getWidgets()[0];
    if (name === "Sem N") dict.set(PDFName.of("AP"), doc.context.obj({}));
    else if (name !== "Normal") dict.delete(PDFName.of("AP"));
  }
  return doc.save({ updateFieldAppearances: false });
}

// Returns the drawing operators of every flattened widget, in field order.
async function flattened(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getForm().getFields().length, 0);
  const xObjects = doc.getPage(0).node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
  return xObjects.keys().map((key) => {
    const stream = xObjects.lookup(key);
    assert.ok(stream instanceof PDFRawStream);
    return Buffer.from(decodePDFRawStream(stream).decode()).toString();
  });
}

test("campos sem aparência não impedem a exportação nem perdem conteúdo", async () => {
  const bytes = await fixture();
  const { fields } = await inspectPdf(bytes);
  assert.equal(fields.length, fieldNames.length);
  const edits: Record<string, string | boolean> = { "Preenchido no app": "Valor novo", "Marca ativa": true };
  const edited = fields.map((f) => ({ ...f, value: edits[f.native!] ?? f.value }));
  const drawings = await flattened(await exportPdf(bytes, edited));
  assert.equal(drawings.length, fieldNames.length);
  const drawn = Object.fromEntries(fieldNames.map((name, i) => [name, drawings[i]]));
  for (const name of ["Vazio", "Sem N", "Marca vazia"]) assert.equal(drawn[name].trim(), "", name);
  for (const name of ["Preenchido no app", "Preenchido no PDF", "Normal"]) assert.match(drawn[name], /Tj/, name);
  assert.notEqual(drawn["Marca ativa"].trim(), "");
});
