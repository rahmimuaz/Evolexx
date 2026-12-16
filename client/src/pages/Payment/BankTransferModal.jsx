import React, { useState, useRef, useEffect } from 'react';
import { toast } from 'react-toastify';
import { useUser } from '../../context/UserContext';
import axios from '../../utils/api.js';
import './BankTransferModal.css';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL;

const BankTransferModal = ({ onClose, onSubmit, isSubmitting = false }) => {
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const { user } = useUser();
  const uploadingRef = useRef(false);
  const fileInputRef = useRef(null);
  const previewUrlRef = useRef(null);

  const busy = uploading || isSubmitting;

  const updatePreviewUrl = (nextUrl) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const handleFileChange = (e) => {
    if (busy) return;
    const file = e.target.files[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        setSelectedFile(null);
        updatePreviewUrl(null);
        setError('File size too large. Maximum size is 5MB.');
        toast.error('File size too large. Maximum size is 5MB.');
        return;
      }

      if (file.type === 'application/pdf' || file.type.startsWith('image/')) {
        setSelectedFile(file);
        updatePreviewUrl(URL.createObjectURL(file));
        setError('');
      } else {
        setSelectedFile(null);
        updatePreviewUrl(null);
        setError('Please upload a PDF or an image file (JPG, PNG, GIF).');
        toast.error('Please upload a PDF or an image file (JPG, PNG, GIF).');
      }
    } else {
      setSelectedFile(null);
      updatePreviewUrl(null);
      setError('');
    }
  };

  const handleSubmit = async () => {
    if (uploadingRef.current || busy) return;

    if (!selectedFile) {
      setError('Please attach your bank transfer proof (PDF or Image).');
      toast.error('Please attach your bank transfer proof (PDF or Image).');
      return;
    }

    if (!user) {
      setError('Please log in to upload files.');
      toast.error('Please log in to upload files.');
      return;
    }

    uploadingRef.current = true;
    setUploading(true);
    setError('');

    try {
      const formData = new FormData();
      formData.append('proof', selectedFile);

      const { data } = await axios.post(
        `${API_BASE_URL}/api/upload/bank-transfer-proof`,
        formData
      );

      const proofId = data?.proofId || data?.fileUrl;
      toast.success('File uploaded successfully! Proceeding with order placement.');
      await onSubmit(proofId);
    } catch (uploadError) {
      const message =
        uploadError?.response?.data?.message ||
        uploadError?.message ||
        'Failed to upload file. Please try again.';
      setError(message);
      toast.error(message);
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <h2 className="modal-title">Bank Transfer Confirmation</h2>
        <p className="modal-description">
          Please transfer the total amount to the following bank details and attach a screenshot or PDF of the transfer confirmation.
        </p>

        <div className="bank-details-box">
          <p>Bank name : Commercial Bank PLC</p>
          <p>Account Name: MMR.MUAZ</p>
          <p>Account Number: 8018815463</p>
          <p>Branch name : Mawanella</p>
        </div>

        <div className="file-upload-section">
  <label htmlFor="transferProof" className="file-upload-label">
    Attach Transfer Proof (PDF or Image - Max 5MB)
  </label>
  <input
    ref={fileInputRef}
    type="file"
    id="transferProof"
    accept="image/*, application/pdf"
    onChange={handleFileChange}
    disabled={busy}
    className="file-input"
  />

  {selectedFile && (
    <div className="selected-file-info">
      <p className="selected-file-name">
        Selected file: {selectedFile.name} ({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)
      </p>
      <button
        type="button"
        className="remove-file-button"
        disabled={busy}
        onClick={() => {
          setSelectedFile(null);
          updatePreviewUrl(null);
          setError('');
          if (fileInputRef.current) {
            fileInputRef.current.value = '';
          }
        }}
      >
        Remove
      </button>
    </div>
  )}

  {previewUrl && selectedFile && selectedFile.type.startsWith('image/') && (
    <div className="preview-container">
      <img src={previewUrl} alt="File Preview" className="image-preview" />
    </div>
  )}
  {previewUrl && selectedFile && selectedFile.type === 'application/pdf' && (
    <div className="preview-container">
      <p className="pdf-info">PDF file attached. Preview not available here.</p>
    </div>
  )}

  {error && (
    <p className="error-message">{error}</p>
  )}
</div>


        <div className="modal-actions">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="modal-button cancel-button"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!selectedFile || busy}
            className="modal-button confirm-button"
          >
            {isSubmitting ? 'Placing Order...' : uploading ? 'Uploading...' : 'Confirm Transfer'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default BankTransferModal;
