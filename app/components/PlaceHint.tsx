/** What a place is and where, with where standing out: places of the same name are told apart by it. */
export default function PlaceHint({ label }: { label: string }) {
  const [what, where] = label.split(" · perto de ");
  if (!where) return label;
  return (
    <>
      <strong className="font-bold text-foreground">Perto de {where}</strong> · {what}
    </>
  );
}
