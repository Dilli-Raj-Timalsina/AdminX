import { describe, expect, it } from "vitest";

import { resolveEntity } from "@/entities";
import { type RequestOptions, readRequests } from "../requests";

const patients = resolveEntity({
  key: "clinicPatients",
  dbConfig: { timestamps: true },
  fields: [
    { key: "name", dbConfig: { type: "varchar" }, saveOptions: { trim: true, minLength: 2 } },
    { key: "phoneNumber", dbConfig: { type: "varchar" } },
    { key: "age", dbConfig: { type: "integer", nullable: true }, saveOptions: { min: 0 } },
    { key: "weight", dbConfig: { type: "float" } },
    { key: "active", dbConfig: { type: "boolean" } },
    { key: "born", dbConfig: { type: "date" } },
    {
      key: "tags",
      dbConfig: { type: "jsonb" },
      inputOptions: { type: "multi-select", selectOptions: [{ label: "New", value: "new" }] },
    },
  ],
});

const read = (options: RequestOptions) => readRequests([patients], options).get("clinic_patients");
const filled = (text: string) => read({ fill: [`clinic_patients.${text}`] })?.fill;

describe("readRequests", () => {
  it("finds a table and a field by name or by key", () => {
    const wanted = new Map([["phone", "phone_number"]]);
    expect(read({ rename: ["clinic_patients.phone=phone_number"] })?.rename).toEqual(wanted);
    expect(read({ rename: ["clinicPatients.phone=phoneNumber"] })?.rename).toEqual(wanted);
    expect(read({ drop: ["clinicPatients.fax", "clinic_patients.old notes"] })?.drop).toEqual(
      new Set(["fax", "old notes"]),
    );
    expect(readRequests([patients], {}).size).toBe(0);
  });

  it.each<[string, unknown]>([
    ["name= Asha ", "Asha"],
    ["phoneNumber=a=b", "a=b"],
    ["phone_number=", ""],
    ["age=34", 34],
    ["weight=-1.5", -1.5],
    ["active=true", true],
    ["active=false", false],
    ["born=2025-01-31", "2025-01-31"],
    ['tags=["new","new"]', '["new"]'],
  ])("reads the value in %s as the API would store it", (text, value) => {
    expect([...(filled(text)?.values() ?? [])][0].value).toEqual(value);
  });

  it.each<[RequestOptions, string]>([
    [{ fill: ["clinic_patients.name=A"] }, "--fill clinic_patients.name=A: Name must be at least 2 characters long"],
    [{ fill: ["clinic_patients.age=-1"] }, "Age must be at least 0"],
    [{ fill: ["clinic_patients.age=old"] }, "expected number, received string"],
    [{ fill: ["clinic_patients.active=yes"] }, "expected boolean, received string"],
    [{ fill: ["clinic_patients.tags=new"] }, `new isn't JSON. Text in JSON has quotes: '"new"'`],
    [{ fill: ['clinic_patients.tags=["old"]'] }, "Invalid enum value. Expected 'new', received 'old'"],
    [{ fill: ["clinic_patients.id=1"] }, "each row needs an id of its own"],
    [{ fill: ["clinic_patients.createdAt=2025-01-31"] }, "AdminX fills this column in with the current time"],
    [{ fill: ["clinic_patients.nmae=x"] }, "the definition has no field nmae. Did you mean name?"],
    [{ fill: ["patient.name=x"] }, "no entity has the table patient. The tables are clinic_patients."],
    [{ drop: ["clinic_patint.name"] }, "no entity has the table clinic_patint. Did you mean clinic_patients?"],
    [{ drop: ["name"] }, "--drop name: it has to be --drop table.column"],
    [{ rename: ["clinic_patients.name"] }, "it has to be --rename table.old=new"],
    [{ rename: ["clinic_patients.fax=nothing"] }, "the definition has no field nothing"],
    [{ fill: ["clinic_patients.name"] }, "it has to be --fill table.column=value"],
  ])("refuses %j", (options, message) => {
    expect(() => read(options)).toThrow(message);
  });
});
