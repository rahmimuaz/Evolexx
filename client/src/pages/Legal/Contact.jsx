import React from 'react';
import { FaMapMarkerAlt, FaPhone, FaEnvelope, FaClock } from 'react-icons/fa';
import Footer from '../../components/Footer/Footer';
import './Legal.css';

const Contact = () => {
  return (
    <div className="legal-page">
      <div className="legal-container">
        <div className="legal-header">
          <h1>Contact Us</h1>
          <p>For questions about products, orders or returns, please email or call EVOLEXX.</p>
        </div>

        <div className="contact-grid">
          {/* Contact Information */}
          <div className="contact-info">
            <h2>Get in Touch</h2>
            
            <div className="contact-item">
              <div className="contact-icon">
                <FaMapMarkerAlt />
              </div>
              <div className="contact-details">
                <h3>Address</h3>
                <p>433/1, Kandy Road, Beligammana, Mawanella, Sri Lanka</p>
              </div>
            </div>

            <div className="contact-item">
              <div className="contact-icon">
                <FaPhone />
              </div>
              <div className="contact-details">
                <h3>Phone</h3>
                <p><a href="tel:+94756031924">+94 75 603 1924</a></p>
              </div>
            </div>

            <div className="contact-item">
              <div className="contact-icon">
                <FaEnvelope />
              </div>
              <div className="contact-details">
                <h3>Email</h3>
                <p><a href="mailto:evolexxlk@gmail.com">evolexxlk@gmail.com</a></p>
              </div>
            </div>

            <div className="contact-item">
              <div className="contact-icon">
                <FaClock />
              </div>
              <div className="contact-details">
                <h3>Business Hours</h3>
                <p>Monday - Friday: 9:00 AM - 6:00 PM</p>
                <p>Saturday: 10:00 AM - 4:00 PM</p>
                <p>Sunday: Closed</p>
              </div>
            </div>
          </div>

          <div className="contact-form-wrapper">
            <h2>Contact by Email or Phone</h2>
            <p>Online message submission is currently unavailable. Please use the email or phone links to contact us directly.</p>
            <p><a href="mailto:evolexxlk@gmail.com">Email EVOLEXX</a></p>
            <p><a href="tel:+94756031924">Call EVOLEXX</a></p>
            <p>The email link opens your email app. You still need to write and send your message there; clicking the link does not send a message from this website.</p>
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
};

export default Contact;

