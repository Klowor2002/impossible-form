// The Department's seal, shown wherever the scaffold expects a logo.
export const OPENUI_LOGO = "/permit-seal.svg";

function FormCode({ code }: { code: string }) {
  return <span className="form-code">{code}</span>;
}

// Each starter is a form on the Department's shelf, code and all.
export const STARTERS = [
  {
    displayText: "Permit to Keep a Houseplant",
    prompt:
      "I would like to file a Permit to Keep a Houseplant. My plant is a monstera named Gerald. Please open my case.",
    icon: <FormCode code="IF-A" />,
  },
  {
    displayText: "Licence for a Pet Rock",
    prompt:
      "I would like to file a Licence for a Pet Rock. The rock's name is Kevin and he has never once caused trouble. Please open my case.",
    icon: <FormCode code="IF-B" />,
  },
  {
    displayText: "Permission to Exist on a Tuesday",
    prompt:
      "I would like to file for Permission to Exist on a Tuesday. Just the one Tuesday. Please open my case.",
    icon: <FormCode code="IF-C" />,
  },
];
