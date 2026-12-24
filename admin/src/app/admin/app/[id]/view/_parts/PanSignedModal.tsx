"use client";

// Loan View · the "PAN card not signed" pop-up: an approved loan whose PAN card on
// file (applicant or co-applicant, lib/id-checks unsignedPans) isn't signed, so the
// team takes a signed PAN card photo from the customer (pointers 23/12/2026). The
// page opens it once per visit; "Upload signed PAN" goes to the form step with it.

import { useId } from "react";
import Modal from "@/components/ui/Modal";

export default function PanSignedModal({ names, onUpload, onClose }: {
  /** The unsigned people's names (applicant first). */
  names: string[];
  onUpload: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const cards = names.length > 1 ? "PAN cards aren't" : "PAN card isn't";
  return (
    <Modal onClose={onClose} closeOnEscape className="w-full max-w-md bg-white rounded-lg shadow-lg p-6" aria-labelledby={titleId} aria-describedby={textId}>
      <h3 id={titleId} className="font-semibold text-[18px] text-cc-ink">PAN card not signed</h3>
      <p id={textId} className="text-[13.5px] text-cc-muted mt-1.5">
        {`${names.join(" and ")}'s ${cards} signed. Take a signed PAN card photo from the customer and upload it.`}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose}
          className="text-[13px] font-semibold px-3 py-2 rounded-[8px] border border-cc-line bg-white text-cc-ink hover:bg-cc-wash">
          Later
        </button>
        <button type="button" onClick={onUpload}
          className="text-[13px] font-semibold px-3 py-2 rounded-[8px] bg-cc-green text-white hover:bg-cc-green-hover">
          Upload signed PAN
        </button>
      </div>
    </Modal>
  );
}
